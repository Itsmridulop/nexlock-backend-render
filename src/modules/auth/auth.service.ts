import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../../config";
import { AuthRepository } from "./auth.repository";
import { ApiError, UnauthorizedError, BadRequestError, ForbiddenError, NotFoundError } from "../../utils/api-errors";
import { randomUUID } from "node:crypto";

/** Converts days to milliseconds */
const daysToMs = (days: number) => days * 24 * 60 * 60 * 1000;

export class AuthService {
  private authRepository = new AuthRepository();

  /**
   * Calculate refresh token and session expiry based on rememberMe flag.
   */
  private getSessionDuration(rememberMe: boolean): number {
    const days = rememberMe
      ? config.security.refreshTokenRememberDays
      : config.security.refreshTokenExpiryDays;
    return daysToMs(days);
  }

  async login(
    body: any,
    ipAddress?: string,
    userAgent?: string
  ) {
    const { email, password, rememberMe = false } = body;
    const user = await this.authRepository.findUserByEmail(email);

    if (!user) {
      await this.authRepository.createLoginHistory({
        email,
        status: "failed",
        failReason: "invalid_credentials",
        ipAddress,
        userAgent,
      });
      throw new UnauthorizedError("Invalid email or password");
    }

    // Check account lockout
    if (user.lockoutUntil && user.lockoutUntil > new Date()) {
      await this.authRepository.createLoginHistory({
        email,
        userId: user.id,
        status: "failed",
        failReason: "locked",
        ipAddress,
        userAgent,
      });
      const minutesLeft = Math.ceil((user.lockoutUntil.getTime() - Date.now()) / 60000);
      throw new ApiError(423, `Account is temporarily locked. Try again in ${minutesLeft} minutes.`);
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      // Increment failed attempts
      const attempts = user.failedLoginAttempts + 1;
      const updates: any = { failedLoginAttempts: attempts };

      if (attempts >= 5) {
        updates.lockoutUntil = new Date(Date.now() + 15 * 60 * 1000); // 15 mins lock
        updates.failedLoginAttempts = 0; // reset counter after locking
      }

      await this.authRepository.updateUser(user.id, updates);

      await this.authRepository.createLoginHistory({
        email,
        userId: user.id,
        status: "failed",
        failReason: attempts >= 5 ? "locked" : "invalid_credentials",
        ipAddress,
        userAgent,
      });

      if (attempts >= 5) {
        throw new ApiError(423, "Account is temporarily locked due to 5 failed attempts. Try again in 15 minutes.");
      }
      throw new UnauthorizedError("Invalid email or password");
    }

    // Reset failed attempts upon successful authentication
    await this.authRepository.updateUser(user.id, {
      failedLoginAttempts: 0,
      lockoutUntil: null,
    });

    // MFA has been removed platform-wide — login always issues tokens directly.
    const sessionDuration = this.getSessionDuration(rememberMe);

    const session = await this.authRepository.createSession({
      userId: user.id,
      userAgent,
      ipAddress,
      expiresAt: new Date(Date.now() + sessionDuration),
    });

    const refreshToken = randomUUID();
    const refreshExpiresAt = new Date(Date.now() + sessionDuration);
    await this.authRepository.createRefreshToken({
      token: refreshToken,
      userId: user.id,
      sessionId: session.id,
      expiresAt: refreshExpiresAt,
    });

    const permissions = user.role.rolePermissions.map((rp) => rp.permissionKey);
    const accessToken = jwt.sign(
      {
        userId: user.id,
        sessionId: session.id,
        role: user.role.name,
        email: user.email,
        permissions,
        tenantId: user.tenantId,
        dealerId: user.dealerId,
      },
      config.security.jwtSecret,
      { expiresIn: config.security.jwtExpiration }
    );

    // Write audit log for login
    await this.authRepository.createAuditLog({
      tenantId: user.tenantId,
      actorType: "user",
      actorId: user.id,
      actorEmail: user.email,
      action: "user.login",
      targetId: user.id,
      category: "user",
      ipAddress: ipAddress || "127.0.0.1",
      userAgent,
      details: { mfaEnabled: false },
    });

    return {
      mfaRequired: false,
      accessToken,
      refreshToken,
      refreshMaxAge: sessionDuration,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role.name,
        permissions,
        // Previously omitted here even though the JWT itself carries dealerId — clients
        // (e.g. the Dealer App's admin-login fallback) had no way to read it from the
        // response body at all.
        dealerId: user.dealerId,
        dealerName: (user as any).dealer?.name ?? null,
      },
    };
  }

  async refresh(
    refreshTokenStr: string,
    ipAddress?: string,
    userAgent?: string
  ) {
    const record = await this.authRepository.findRefreshToken(refreshTokenStr);

    if (!record || record.isRevoked) {
      throw new UnauthorizedError("Invalid or revoked refresh token");
    }

    if (record.expiresAt < new Date()) {
      throw new UnauthorizedError("Refresh token has expired");
    }

    // Refresh Token Rotation (RTR) - Detect Reuse Attack
    if (record.isUsed) {
      // Critical security event: token has already been exchanged once.
      // Revoke the entire session and all keys associated with it immediately!
      await this.authRepository.revokeSession(record.sessionId);
      await this.authRepository.revokeRefreshTokensForSession(record.sessionId);

      // Audit reuse warning
      await this.authRepository.createAuditLog({
        tenantId: record.user.tenantId,
        actorType: "system",
        actorId: record.userId,
        actorEmail: record.user.email,
        action: "security.token_reuse_detected",
        targetId: record.sessionId,
        category: "system",
        ipAddress: ipAddress || "127.0.0.1",
        userAgent,
        details: { token: refreshTokenStr, sessionId: record.sessionId },
      });

      throw new ForbiddenError("Security alert: Access session revoked due to token reuse detection");
    }

    // Check if session is revoked
    if (record.session.isRevoked || record.session.expiresAt < new Date()) {
      throw new UnauthorizedError("Session has expired or has been revoked");
    }

    // Mark current refresh token as used
    await this.authRepository.markRefreshTokenAsUsed(record.id);

    // Issue new Refresh Token (keep same expiry as original)
    const newRefreshTokenStr = randomUUID();
    await this.authRepository.createRefreshToken({
      token: newRefreshTokenStr,
      userId: record.userId,
      sessionId: record.sessionId,
      expiresAt: record.expiresAt, // keep original session expiry duration
    });

    const user = await this.authRepository.findUserById(record.userId);
    if (!user) {
      throw new UnauthorizedError("User no longer exists");
    }

    const permissions = user.role.rolePermissions.map((rp) => rp.permissionKey);
    const accessToken = jwt.sign(
      {
        userId: user.id,
        sessionId: record.sessionId,
        role: user.role.name,
        email: user.email,
        permissions,
        tenantId: user.tenantId,
        dealerId: user.dealerId,
      },
      config.security.jwtSecret,
      { expiresIn: config.security.jwtExpiration }
    );

    // Calculate remaining cookie maxAge from the refresh token's expiry
    const refreshMaxAge = Math.max(0, record.expiresAt.getTime() - Date.now());

    return {
      accessToken,
      refreshToken: newRefreshTokenStr,
      refreshMaxAge,
    };
  }

  async logout(
    refreshTokenStr: string,
    ipAddress?: string,
    userAgent?: string
  ) {
    const record = await this.authRepository.findRefreshToken(refreshTokenStr);
    if (record) {
      await this.authRepository.revokeSession(record.sessionId);
      await this.authRepository.revokeRefreshTokensForSession(record.sessionId);

      await this.authRepository.createAuditLog({
        tenantId: record.user.tenantId,
        actorType: "user",
        actorId: record.userId,
        actorEmail: record.user.email,
        action: "user.logout",
        targetId: record.sessionId,
        category: "user",
        ipAddress: ipAddress || "127.0.0.1",
        userAgent,
      });
    }
  }

  async forgotPassword(email: string, ipAddress?: string, userAgent?: string) {
    const user = await this.authRepository.findUserByEmail(email);
    // Generic response to avoid account enumeration
    if (!user) {
      console.log(`[Forgot Password] Requested for non-existent email: ${email}`);
      return;
    }

    const resetToken = randomUUID();
    await this.authRepository.createPasswordResetToken({
      userId: user.id,
      token: resetToken,
      expiresAt: new Date(Date.now() + 1 * 60 * 60 * 1000), // 1 hour expiry
    });

    console.log(`[Forgot Password] Simulated Reset link for ${user.email}: http://localhost:8080/reset-password?token=${resetToken}`);

    await this.authRepository.createAuditLog({
      tenantId: user.tenantId,
      actorType: "user",
      actorId: user.id,
      actorEmail: user.email,
      action: "user.password_reset_requested",
      targetId: user.id,
      category: "user",
      ipAddress: ipAddress || "127.0.0.1",
      userAgent,
    });
  }

  async resetPassword(body: any, ipAddress?: string, userAgent?: string) {
    const { token, password } = body;
    const resetRecord = await this.authRepository.findPasswordResetToken(token);

    if (!resetRecord || resetRecord.isUsed || resetRecord.expiresAt < new Date()) {
      throw new BadRequestError("Invalid or expired password reset token");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await this.authRepository.updateUser(resetRecord.userId, {
      passwordHash,
      failedLoginAttempts: 0,
      lockoutUntil: null,
    });

    await this.authRepository.markPasswordResetTokenAsUsed(resetRecord.id);

    await this.authRepository.createAuditLog({
      tenantId: resetRecord.user.tenantId,
      actorType: "user",
      actorId: resetRecord.userId,
      actorEmail: resetRecord.user.email,
      action: "user.password_reset_completed",
      targetId: resetRecord.userId,
      category: "user",
      ipAddress: ipAddress || "127.0.0.1",
      userAgent,
    });
  }

  async changePassword(userId: string, body: any, ipAddress?: string, userAgent?: string) {
    const { currentPassword, newPassword } = body;
    const user = await this.authRepository.findUserById(userId);

    if (!user) {
      throw new NotFoundError("User not found");
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError("Incorrect current password");
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.authRepository.updateUser(user.id, {
      passwordHash,
    });

    await this.authRepository.createAuditLog({
      tenantId: user.tenantId,
      actorType: "user",
      actorId: user.id,
      actorEmail: user.email,
      action: "user.password_changed",
      targetId: user.id,
      category: "user",
      ipAddress: ipAddress || "127.0.0.1",
      userAgent,
    });
  }

  async getProfile(userId: string) {
    const user = await this.authRepository.findUserById(userId);
    if (!user) {
      throw new NotFoundError("User not found");
    }
    const { passwordHash, ...safeUser } = user;
    return safeUser;
  }
}

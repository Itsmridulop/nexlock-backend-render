import { DealerStaffRepository } from "./dealer-staff.repository";
import { ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from "../../utils/api-errors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { config } from "../../config";
import { Prisma } from "@prisma/client";
import { eventDispatcher } from "../../events/event-dispatcher";
import { prisma } from "../../config/db";
import { DEFAULT_STAFF_PERMISSIONS } from "./dealer-staff.constants";

export class DealerStaffService {
  private staffRepository = new DealerStaffRepository();

  async login(body: any, ipAddress?: string, userAgent?: string) {
    const { email, password } = body;
    const staff = await prisma.dealerStaff.findFirst({
      where: { email, deletedAt: null },
      include: { dealer: true },
    });

    if (!staff || staff.status !== "active") {
      await prisma.dealerStaffLoginHistory.create({
        data: {
          email,
          staffId: staff?.id || null,
          status: "failed",
          failReason: !staff ? "invalid_credentials" : "account_inactive",
          ipAddress,
          userAgent,
        },
      });
      throw new UnauthorizedException("Invalid email or password");
    }

    const isMatch = await bcrypt.compare(password, staff.passwordHash);
    if (!isMatch) {
      await prisma.dealerStaffLoginHistory.create({
        data: {
          email,
          staffId: staff.id,
          status: "failed",
          failReason: "invalid_credentials",
          ipAddress,
          userAgent,
        },
      });
      throw new UnauthorizedException("Invalid email or password");
    }

    const sessionDuration = 30 * 24 * 60 * 60 * 1000; // 30 days
    const expiresAt = new Date(Date.now() + sessionDuration);
    const session = await prisma.dealerStaffSession.create({
      data: {
        staffId: staff.id,
        ipAddress,
        userAgent,
        expiresAt,
      },
    });

    const accessToken = jwt.sign(
      {
        userId: staff.id,
        sessionId: session.id,
        role: "Dealer Staff",
        email: staff.email,
        permissions: staff.permissions || [],
        tenantId: staff.tenantId,
        dealerId: staff.dealerId,
        isStaff: true,
        // Lets the admin panel gate the Distributor Portal nav without an extra round-trip —
        // see Dealer.isDistributor. Re-issued on every login/refresh so a promotion/demotion by
        // Admin takes effect the next time this staff member signs in, without a DB read on
        // every request (requireDistributor still re-checks live for the actual route gate).
        isDistributor: staff.dealer.isDistributor,
        // Lets the dealer app show/hide opt-in command buttons (WALLPAPER_OVERLAY, ALARM, …)
        // without an extra round-trip — see Dealer.enabledFeatures. Same re-issue-on-login
        // reasoning as isDistributor above; CommandService.queueCommand still re-checks live
        // against the DB for the actual enforcement, this is display-only.
        enabledFeatures: staff.dealer.enabledFeatures,
      },
      config.security.jwtSecret,
      { expiresIn: config.security.jwtExpiration }
    );

    // Refresh token — previously missing entirely for dealer-staff sessions. Without this,
    // the access token above is the only credential a dealer-app client has, forcing a full
    // re-login on every expiry (roughly 30-60 minutes) instead of a silent refresh.
    const refreshToken = randomUUID();
    await this.staffRepository.createRefreshToken({
      token: refreshToken,
      staffId: staff.id,
      sessionId: session.id,
      expiresAt,
    });

    await prisma.dealerStaffLoginHistory.create({
      data: {
        email,
        staffId: staff.id,
        status: "success",
        ipAddress,
        userAgent,
      },
    });

    return {
      accessToken,
      refreshToken,
      refreshMaxAge: sessionDuration,
      staff: {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        dealerId: staff.dealerId,
        dealerName: staff.dealer?.name,
        tenantId: staff.tenantId,
        permissions: staff.permissions,
        // Opt-in commands this dealer can use (WALLPAPER_OVERLAY, ALARM, …) — see
        // Dealer.enabledFeatures. Unlike isDistributor (JWT-only, consumed by the admin web
        // app's Distributor Portal login), this needs to be a plain response field too: the
        // mobile dealer app doesn't decode its own JWT client-side anywhere.
        enabledFeatures: staff.dealer?.enabledFeatures ?? [],
      },
    };
  }

  /**
   * Rotation-with-reuse-detection refresh, mirroring AuthService#refresh (the admin/User
   * equivalent) exactly — a used-and-replayed refresh token revokes the entire session and
   * every refresh token issued under it, not just the one being replayed.
   */
  async refresh(refreshTokenStr: string, ipAddress?: string, userAgent?: string) {
    const record = await this.staffRepository.findRefreshToken(refreshTokenStr);

    if (!record || record.isRevoked) {
      throw new UnauthorizedException("Invalid or revoked refresh token");
    }
    if (record.expiresAt < new Date()) {
      throw new UnauthorizedException("Refresh token has expired");
    }

    if (record.isUsed) {
      await this.staffRepository.revokeSession(record.sessionId);
      await this.staffRepository.revokeRefreshTokensForSession(record.sessionId);

      await eventDispatcher.publish("security.token_reuse_detected", {
        tenantId: record.staff.tenantId,
        event: "security.token_reuse_detected",
        module: "AUTH",
        category: "system",
        data: { token: refreshTokenStr, sessionId: record.sessionId, staffId: record.staffId },
        actor: { userId: record.staffId, email: record.staff.email },
      });

      throw new ForbiddenException("Security alert: Access session revoked due to token reuse detection");
    }

    if (record.session.isRevoked || record.session.expiresAt < new Date()) {
      throw new UnauthorizedException("Session has expired or has been revoked");
    }

    await this.staffRepository.markRefreshTokenAsUsed(record.id);

    const newRefreshTokenStr = randomUUID();
    await this.staffRepository.createRefreshToken({
      token: newRefreshTokenStr,
      staffId: record.staffId,
      sessionId: record.sessionId,
      expiresAt: record.expiresAt, // keep original session expiry
    });

    const staff = record.staff;
    const accessToken = jwt.sign(
      {
        userId: staff.id,
        sessionId: record.sessionId,
        role: "Dealer Staff",
        email: staff.email,
        permissions: staff.permissions || [],
        tenantId: staff.tenantId,
        dealerId: staff.dealerId,
        isStaff: true,
        isDistributor: staff.dealer.isDistributor,
        enabledFeatures: staff.dealer.enabledFeatures,
      },
      config.security.jwtSecret,
      { expiresIn: config.security.jwtExpiration }
    );

    const refreshMaxAge = Math.max(0, record.expiresAt.getTime() - Date.now());

    return { accessToken, refreshToken: newRefreshTokenStr, refreshMaxAge };
  }

  async logout(refreshTokenStr: string) {
    const record = await this.staffRepository.findRefreshToken(refreshTokenStr);
    if (record) {
      await this.staffRepository.revokeSession(record.sessionId);
      await this.staffRepository.revokeRefreshTokensForSession(record.sessionId);
    }
  }

  async updateFcmToken(staffId: string, tenantId: string, fcmToken: string) {
    await prisma.dealerStaff.updateMany({
      where: { id: staffId, tenantId, deletedAt: null },
      data: { fcmToken },
    });
  }

  async createStaff(dealerId: string, tenantId: string, operatorId: string, data: any, isSuperAdmin: boolean) {
    // Email uniqueness check under same tenant context
    const existing = await this.staffRepository.findStaffByEmail(tenantId, data.email);
    if (existing) {
      throw new ConflictException("A dealer staff member with this email address is already registered.");
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    // A Dealer Admin adding a team member from the app can never grant staff.* permissions —
    // client-supplied `permissions` is only honored for a Super Admin caller (web admin panel).
    // Without this, a Dealer Admin (or a modified client) could hand a new hire the ability to
    // onboard further staff themselves, which is exactly what this permission split is meant
    // to prevent.
    const permissions = isSuperAdmin ? (data.permissions || DEFAULT_STAFF_PERMISSIONS) : DEFAULT_STAFF_PERMISSIONS;

    const newStaffData: Prisma.DealerStaffUncheckedCreateInput = {
      dealerId,
      tenantId,
      name: data.name,
      email: data.email,
      passwordHash,
      status: data.status || "active",
      permissions,
      createdBy: operatorId,
      updatedBy: operatorId,
    };

    const result = await this.staffRepository.createStaff(newStaffData);

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.staff.created", {
      tenantId,
      event: "dealer.staff.created",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  async updateStaff(id: string, dealerId: string, tenantId: string, operatorId: string, data: any) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }

    const updatePayload: Prisma.DealerStaffUpdateInput = {};

    if (data.name !== undefined) updatePayload.name = data.name;
    if (data.status !== undefined) updatePayload.status = data.status;
    if (data.permissions !== undefined) updatePayload.permissions = data.permissions;

    if (data.email !== undefined && data.email !== staff.email) {
      const existing = await this.staffRepository.findStaffByEmail(tenantId, data.email);
      if (existing) {
        throw new ConflictException("A dealer staff member with this email address is already registered.");
      }
      updatePayload.email = data.email;
    }

    updatePayload.updatedBy = operatorId;

    return this.staffRepository.updateStaff(id, dealerId, tenantId, updatePayload);
  }

  async getStaffById(id: string, dealerId: string, tenantId: string) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }
    const { passwordHash, ...safeStaff } = staff;
    return safeStaff;
  }

  async listStaff(dealerId: string, tenantId: string, query: any) {
    const { search, status, page, limit, sortBy, sortOrder } = query;

    const skip = (page - 1) * limit;
    const take = limit;

    const [staffList, total] = await Promise.all([
      this.staffRepository.listStaff(dealerId, tenantId, {
        search,
        status,
        skip,
        take,
        sortBy,
        sortOrder,
      }),
      this.staffRepository.countStaff(dealerId, tenantId, {
        search,
        status,
      }),
    ]);

    const safeList = staffList.map(({ passwordHash, ...safeStaff }) => safeStaff);

    return {
      staff: safeList,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async deactivateStaff(id: string, dealerId: string, tenantId: string, operatorId: string) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }

    return this.staffRepository.updateStaff(id, dealerId, tenantId, {
      status: "inactive",
      updatedBy: operatorId,
    });
  }

  async activateStaff(id: string, dealerId: string, tenantId: string, operatorId: string) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }

    return this.staffRepository.updateStaff(id, dealerId, tenantId, {
      status: "active",
      updatedBy: operatorId,
    });
  }

  async resetPassword(id: string, dealerId: string, tenantId: string, operatorId: string, data: any) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    await this.staffRepository.updateStaff(id, dealerId, tenantId, {
      passwordHash,
      updatedBy: operatorId,
    });
  }

  async softDeleteStaff(id: string, dealerId: string, tenantId: string, operatorId: string) {
    const staff = await this.staffRepository.findStaffById(id, dealerId, tenantId);
    if (!staff) {
      throw new NotFoundException("Staff member not found");
    }

    await this.staffRepository.updateStaff(id, dealerId, tenantId, {
      deletedAt: new Date(),
      updatedBy: operatorId,
    });
  }
}

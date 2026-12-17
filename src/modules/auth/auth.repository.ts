import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class AuthRepository {
  async findUserByEmail(email: string) {
    return prisma.user.findFirst({
      where: { email, deletedAt: null },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: {
                permission: true,
              },
            },
          },
        },
        dealer: true,
      },
    });
  }

  async findUserById(id: string) {
    return prisma.user.findUnique({
      where: { id },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: {
                permission: true,
              },
            },
          },
        },
        dealer: true,
      },
    });
  }

  async updateUser(id: string, data: Prisma.UserUpdateInput) {
    return prisma.user.update({
      where: { id },
      data,
    });
  }

  async createSession(data: {
    userId: string;
    userAgent?: string;
    ipAddress?: string;
    expiresAt: Date;
  }) {
    return prisma.userSession.create({
      data,
    });
  }

  async findSessionById(id: string) {
    return prisma.userSession.findUnique({
      where: { id },
      include: { user: true },
    });
  }

  async revokeSession(id: string) {
    return prisma.userSession.update({
      where: { id },
      data: { isRevoked: true },
    });
  }

  async createRefreshToken(data: {
    token: string;
    userId: string;
    sessionId: string;
    expiresAt: Date;
  }) {
    return prisma.refreshToken.create({
      data,
    });
  }

  async findRefreshToken(token: string) {
    return prisma.refreshToken.findUnique({
      where: { token },
      include: { session: true, user: true },
    });
  }

  async markRefreshTokenAsUsed(id: string) {
    return prisma.refreshToken.update({
      where: { id },
      data: { isUsed: true },
    });
  }

  async revokeRefreshTokensForSession(sessionId: string) {
    return prisma.refreshToken.updateMany({
      where: { sessionId, isRevoked: false },
      data: { isRevoked: true },
    });
  }

  async createLoginHistory(data: {
    email: string;
    userId?: string;
    ipAddress?: string;
    userAgent?: string;
    status: string;
    failReason?: string;
  }) {
    return prisma.loginHistory.create({
      data,
    });
  }

  async createPasswordResetToken(data: {
    userId: string;
    token: string;
    expiresAt: Date;
  }) {
    return prisma.passwordResetToken.create({
      data,
    });
  }

  async findPasswordResetToken(token: string) {
    return prisma.passwordResetToken.findUnique({
      where: { token },
      include: { user: true },
    });
  }

  async markPasswordResetTokenAsUsed(id: string) {
    return prisma.passwordResetToken.update({
      where: { id },
      data: { isUsed: true },
    });
  }

  async createAuditLog(data: {
    tenantId: string;
    actorType: string;
    actorId: string;
    actorEmail: string;
    action: string;
    targetId: string;
    category: string;
    ipAddress: string;
    userAgent?: string;
    details?: Prisma.InputJsonValue;
  }) {
    return prisma.auditLog.create({
      data,
    });
  }
}

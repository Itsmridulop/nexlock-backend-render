import bcrypt from "bcryptjs";
import { prisma } from "../../config/db";
import { eventDispatcher } from "../../events/event-dispatcher";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";

export class UserService {
  public async list(tenantId: string, query: any) {
    const { search, status, roleId, dealerId, page = 1, limit = 10, sortBy = "createdAt", sortOrder = "desc" } = query;
    const skip = (page - 1) * limit;

    const where: any = {
      tenantId,
      deletedAt: null,
    };

    if (status) {
      where.status = status;
    }

    if (roleId) {
      where.roleId = roleId;
    }

    if (dealerId) {
      where.dealerId = dealerId;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: {
          role: true,
          dealer: true,
          sessions: {
            where: {
              isRevoked: false,
              expiresAt: { gt: new Date() },
            },
          },
        },
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    return {
      items: items.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        roleId: u.roleId,
        role: u.role.name,
        dealerId: u.dealerId,
        dealerName: u.dealer?.name || null,
        status: u.status,
        mfaEnabled: u.mfaEnabled,
        lastActiveAt: u.lastActiveAt,
        createdAt: u.createdAt,
        activeSessionsCount: u.sessions.length,
      })),
      total,
      page,
      limit,
    };
  }

  public async getById(tenantId: string, id: string) {
    const user = await prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        role: true,
        dealer: true,
        sessions: {
          orderBy: { createdAt: "desc" },
        },
        loginHistories: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      roleId: user.roleId,
      role: user.role.name,
      dealerId: user.dealerId,
      dealerName: user.dealer?.name || null,
      status: user.status,
      mfaEnabled: user.mfaEnabled,
      lastActiveAt: user.lastActiveAt,
      createdAt: user.createdAt,
      sessions: user.sessions.map((s) => ({
        id: s.id,
        ipAddress: s.ipAddress || "Unknown",
        userAgent: s.userAgent || "Unknown",
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        isRevoked: s.isRevoked,
      })),
      loginHistories: user.loginHistories.map((h) => ({
        id: h.id,
        ipAddress: h.ipAddress || "Unknown",
        userAgent: h.userAgent || "Unknown",
        status: h.status,
        createdAt: h.createdAt,
      })),
    };
  }

  public async create(tenantId: string, data: any, actor: { userId: string; email: string }) {
    // The DB unique constraint on (tenantId, email) is not scoped to deletedAt, so a
    // soft-deleted row with this email would still collide on the raw insert below —
    // this check must match that, not just look at active users.
    const existing = await prisma.user.findFirst({
      where: { tenantId, email: data.email },
    });

    if (existing) {
      throw new BadRequestException("User with this email already exists");
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = await prisma.user.create({
      data: {
        tenantId,
        name: data.name,
        email: data.email,
        passwordHash,
        roleId: data.roleId,
        dealerId: data.dealerId || null,
        status: data.status || "active",
        mfaEnabled: data.mfaEnabled || false,
      },
      include: { role: true },
    });

    // Dispatch event
    await eventDispatcher.publish("user.created", {
      tenantId,
      event: "user.created",
      module: "USER",
      category: "USER",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role.name,
        status: user.status,
        newValue: user,
      },
    });

    return user;
  }

  public async update(tenantId: string, id: string, data: any, actor: { userId: string; email: string }) {
    const user = await prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: { role: true },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    if (data.email && data.email !== user.email) {
      const existing = await prisma.user.findFirst({
        where: { tenantId, email: data.email, id: { not: id } },
      });
      if (existing) {
        throw new BadRequestException("Email already taken by another user");
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id },
      data: {
        name: data.name,
        email: data.email,
        roleId: data.roleId,
        dealerId: data.dealerId !== undefined ? data.dealerId : undefined,
        status: data.status,
        mfaEnabled: data.mfaEnabled,
      },
      include: { role: true },
    });

    // Dispatch event
    await eventDispatcher.publish("user.updated", {
      tenantId,
      event: "user.updated",
      module: "USER",
      category: "USER",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role.name,
        status: updatedUser.status,
        previousValue: {
          name: user.name,
          email: user.email,
          roleId: user.roleId,
          roleName: user.role.name,
          status: user.status,
          mfaEnabled: user.mfaEnabled,
        },
        newValue: {
          name: updatedUser.name,
          email: updatedUser.email,
          roleId: updatedUser.roleId,
          roleName: updatedUser.role.name,
          status: updatedUser.status,
          mfaEnabled: updatedUser.mfaEnabled,
        },
      },
    });

    return updatedUser;
  }

  public async delete(tenantId: string, id: string, actor: { userId: string; email: string }) {
    const user = await prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    if (user.id === actor.userId) {
      throw new BadRequestException("Cannot delete your own user account");
    }

    await prisma.user.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    // Revoke all active sessions
    await prisma.userSession.updateMany({
      where: { userId: id, isRevoked: false },
      data: { isRevoked: true },
    });

    await eventDispatcher.publish("user.deleted", {
      tenantId,
      event: "user.deleted",
      module: "USER",
      category: "USER",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        previousValue: user,
      },
    });
  }

  public async resetPassword(tenantId: string, id: string, data: any, actor: { userId: string; email: string }) {
    const user = await prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    await prisma.user.update({
      where: { id },
      data: { passwordHash },
    });

    // Revoke all sessions to force login with new credentials
    await prisma.userSession.updateMany({
      where: { userId: id, isRevoked: false },
      data: { isRevoked: true },
    });

    await eventDispatcher.publish("user.password_reset", {
      tenantId,
      event: "user.password_reset",
      module: "USER",
      category: "USER",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });
  }

  public async forceLogout(tenantId: string, id: string, actor: { userId: string; email: string }) {
    const user = await prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    await prisma.userSession.updateMany({
      where: { userId: id, isRevoked: false },
      data: { isRevoked: true },
    });

    await eventDispatcher.publish("user.force_logout", {
      tenantId,
      event: "user.force_logout",
      module: "USER",
      category: "USER",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });
  }
}

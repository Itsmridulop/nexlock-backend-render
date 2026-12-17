import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class DealerStaffRepository {
  async createStaff(data: Prisma.DealerStaffUncheckedCreateInput) {
    return prisma.dealerStaff.create({
      data,
    });
  }

  async updateStaff(id: string, dealerId: string, tenantId: string, data: Prisma.DealerStaffUpdateInput) {
    return prisma.dealerStaff.update({
      where: { id, dealerId, tenantId },
      data,
    });
  }

  async findStaffById(id: string, dealerId: string, tenantId: string) {
    return prisma.dealerStaff.findFirst({
      where: { id, dealerId, tenantId, deletedAt: null },
    });
  }

  async findStaffByEmail(tenantId: string, email: string) {
    return prisma.dealerStaff.findFirst({
      where: { tenantId, email, deletedAt: null },
    });
  }

  async revokeSession(id: string) {
    return prisma.dealerStaffSession.update({
      where: { id },
      data: { isRevoked: true },
    });
  }

  async createRefreshToken(data: { token: string; staffId: string; sessionId: string; expiresAt: Date }) {
    return prisma.dealerStaffRefreshToken.create({ data });
  }

  async findRefreshToken(token: string) {
    return prisma.dealerStaffRefreshToken.findUnique({
      where: { token },
      include: { session: true, staff: { include: { dealer: true } } },
    });
  }

  async markRefreshTokenAsUsed(id: string) {
    return prisma.dealerStaffRefreshToken.update({
      where: { id },
      data: { isUsed: true },
    });
  }

  async revokeRefreshTokensForSession(sessionId: string) {
    return prisma.dealerStaffRefreshToken.updateMany({
      where: { sessionId, isRevoked: false },
      data: { isRevoked: true },
    });
  }

  async listStaff(
    dealerId: string,
    tenantId: string,
    options: {
      search?: string;
      status?: string;
      skip: number;
      take: number;
      sortBy?: string;
      sortOrder?: "asc" | "desc";
    }
  ) {
    const { search, status, skip, take, sortBy = "createdAt", sortOrder = "desc" } = options;

    const where: Prisma.DealerStaffWhereInput = {
      dealerId,
      tenantId,
      deletedAt: null,
    };

    if (status) {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { id: { contains: search, mode: "insensitive" } },
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }

    const orderBy: Prisma.DealerStaffOrderByWithRelationInput = {
      [sortBy]: sortOrder,
    };

    return prisma.dealerStaff.findMany({
      where,
      orderBy,
      skip,
      take,
    });
  }

  async countStaff(
    dealerId: string,
    tenantId: string,
    options: {
      search?: string;
      status?: string;
    }
  ) {
    const { search, status } = options;

    const where: Prisma.DealerStaffWhereInput = {
      dealerId,
      tenantId,
      deletedAt: null,
    };

    if (status) {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { id: { contains: search, mode: "insensitive" } },
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ];
    }

    return prisma.dealerStaff.count({
      where,
    });
  }
}

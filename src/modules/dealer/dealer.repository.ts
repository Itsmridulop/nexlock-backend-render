import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class DealerRepository {
  async createDealer(data: Prisma.DealerUncheckedCreateInput) {
    return prisma.dealer.create({
      data,
    });
  }

  async updateDealer(id: string, tenantId: string, data: Prisma.DealerUpdateInput) {
    return prisma.dealer.update({
      where: { id, tenantId },
      data,
    });
  }

  async findDealerById(id: string, tenantId: string) {
    return prisma.dealer.findFirst({
      where: { id, tenantId, deletedAt: null },
    });
  }

  async findDealerByEmail(tenantId: string, email: string) {
    return prisma.dealer.findFirst({
      where: { tenantId, email, deletedAt: null },
    });
  }

  async findDealerByPhone(tenantId: string, phone: string) {
    return prisma.dealer.findFirst({
      where: { tenantId, phone, deletedAt: null },
    });
  }

  async listDealers(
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

    const where: Prisma.DealerWhereInput = {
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
        { contact: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
      ];
    }

    const orderBy: Prisma.DealerOrderByWithRelationInput = {
      [sortBy]: sortOrder,
    };

    return prisma.dealer.findMany({
      where,
      orderBy,
      skip,
      take,
    });
  }

  async countDealers(
    tenantId: string,
    options: {
      search?: string;
      status?: string;
    }
  ) {
    const { search, status } = options;

    const where: Prisma.DealerWhereInput = {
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
        { contact: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
      ];
    }

    return prisma.dealer.count({
      where,
    });
  }
}

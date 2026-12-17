import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class EmiRepository {
  async create(data: Prisma.EmiUncheckedCreateInput) {
    return prisma.emi.create({
      data,
    });
  }

  async findById(id: string, tenantId: string) {
    return prisma.emi.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        loan: {
          include: {
            customer: true,
            dealer: true,
          },
        },
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
        statusHistory: {
          orderBy: { createdAt: "desc" },
        },
        penalties: true,
        payments: true,
      },
    });
  }

  async update(id: string, tenantId: string, data: Prisma.EmiUpdateInput) {
    return prisma.emi.update({
      where: { id },
      data,
      include: {
        loan: {
          include: {
            customer: true,
            dealer: true,
          },
        },
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
        statusHistory: {
          orderBy: { createdAt: "desc" },
        },
        penalties: true,
        payments: true,
      },
    });
  }

  async findMany(where: Prisma.EmiWhereInput, page: number, limit: number) {
    return prisma.emi.findMany({
      where,
      take: limit,
      skip: (page - 1) * limit,
      orderBy: [
        { dueDate: "asc" },
        { installmentNumber: "asc" },
      ],
      include: {
        loan: {
          include: {
            customer: true,
            dealer: true,
          },
        },
      },
    });
  }

  async count(where: Prisma.EmiWhereInput) {
    return prisma.emi.count({
      where,
    });
  }

  // --- EMI Notes ---
  async createNote(data: Prisma.EmiNoteUncheckedCreateInput) {
    return prisma.emiNote.create({
      data,
    });
  }

  async findNotes(emiId: string) {
    return prisma.emiNote.findMany({
      where: { emiId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
  }

  async deleteNote(id: string) {
    return prisma.emiNote.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  // --- Status History ---
  async createStatusHistory(data: Prisma.EmiStatusHistoryUncheckedCreateInput) {
    return prisma.emiStatusHistory.create({
      data,
    });
  }

  // --- Timeline ---
  async createTimelineEvent(data: Prisma.EmiTimelineUncheckedCreateInput) {
    return prisma.emiTimeline.create({
      data,
    });
  }
}

import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class LoanRepository {
  async create(data: Prisma.LoanUncheckedCreateInput) {
    return prisma.loan.create({
      data,
    });
  }

  async findById(id: string, tenantId: string) {
    return prisma.loan.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        customer: true,
        dealer: true,
        documents: true,
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        statusHistory: {
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
  }

  async findByCode(loanCode: string, tenantId: string) {
    return prisma.loan.findFirst({
      where: { loanCode, tenantId, deletedAt: null },
      include: {
        customer: true,
        dealer: true,
      },
    });
  }

  async update(id: string, tenantId: string, data: Prisma.LoanUpdateInput) {
    return prisma.loan.update({
      where: { id },
      data,
      include: {
        customer: true,
        dealer: true,
        documents: true,
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        statusHistory: {
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
  }

  async count(where: Prisma.LoanWhereInput) {
    return prisma.loan.count({
      where,
    });
  }

  async findMany(
    where: Prisma.LoanWhereInput,
    page: number,
    limit: number,
    orderBy: Prisma.LoanOrderByWithRelationInput
  ) {
    return prisma.loan.findMany({
      where,
      take: limit,
      skip: (page - 1) * limit,
      orderBy,
      include: {
        customer: true,
        dealer: true,
      },
    });
  }

  async delete(id: string) {
    return prisma.loan.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  // --- Loan Notes ---
  async createNote(data: Prisma.LoanNoteUncheckedCreateInput) {
    return prisma.loanNote.create({
      data,
    });
  }

  async findNotes(loanId: string) {
    return prisma.loanNote.findMany({
      where: { loanId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
  }

  async deleteNote(id: string) {
    return prisma.loanNote.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  // --- Loan Documents ---
  async createDocument(data: Prisma.LoanDocumentUncheckedCreateInput) {
    return prisma.loanDocument.create({
      data,
    });
  }

  async findDocuments(loanId: string) {
    return prisma.loanDocument.findMany({
      where: { loanId },
      orderBy: { uploadedAt: "desc" },
    });
  }

  // --- Status History ---
  async createStatusHistory(data: Prisma.LoanStatusHistoryUncheckedCreateInput) {
    return prisma.loanStatusHistory.create({
      data,
    });
  }

  async findStatusHistory(loanId: string) {
    return prisma.loanStatusHistory.findMany({
      where: { loanId },
      orderBy: { createdAt: "desc" },
    });
  }

  // --- Timeline ---
  async createTimelineEvent(data: Prisma.LoanTimelineUncheckedCreateInput) {
    return prisma.loanTimeline.create({
      data,
    });
  }

  async findTimelineEvents(loanId: string) {
    return prisma.loanTimeline.findMany({
      where: { loanId },
      orderBy: { createdAt: "desc" },
    });
  }
}

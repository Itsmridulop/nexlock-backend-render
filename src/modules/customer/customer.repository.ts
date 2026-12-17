import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";

export class CustomerRepository {
  async create(data: Prisma.CustomerUncheckedCreateInput) {
    return prisma.customer.create({
      data,
    });
  }

  async findById(id: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        dealer: true,
        references: true,
        documents: true,
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
  }

  async findByCode(code: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { customerCode: code, tenantId, deletedAt: null },
    });
  }

  async findByPhone(phone: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { phone, tenantId, deletedAt: null },
    });
  }

  async findByEmail(email: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { email, tenantId, deletedAt: null },
    });
  }

  async findByAadhaar(aadhaarNumber: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { aadhaarNumber, tenantId, deletedAt: null },
    });
  }

  async findByPan(panNumber: string, tenantId: string) {
    return prisma.customer.findFirst({
      where: { panNumber, tenantId, deletedAt: null },
    });
  }

  async update(id: string, tenantId: string, data: Prisma.CustomerUpdateInput) {
    return prisma.customer.update({
      where: { id },
      data,
      include: {
        dealer: true,
        references: true,
        documents: true,
        notes: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
        },
        timelineEvents: {
          orderBy: { createdAt: "desc" },
        },
      },
    });
  }

  async count(where: Prisma.CustomerWhereInput) {
    return prisma.customer.count({
      where,
    });
  }

  async findMany(
    where: Prisma.CustomerWhereInput,
    page: number,
    limit: number,
    orderBy: Prisma.CustomerOrderByWithRelationInput
  ) {
    return prisma.customer.findMany({
      where,
      take: limit,
      skip: (page - 1) * limit,
      orderBy,
      include: {
        dealer: true,
        references: true,
        documents: true,
      },
    });
  }

  async delete(id: string) {
    return prisma.customer.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  // --- Customer Notes ---
  async createNote(data: Prisma.CustomerNoteUncheckedCreateInput) {
    return prisma.customerNote.create({
      data,
    });
  }

  async findNotes(customerId: string) {
    return prisma.customerNote.findMany({
      where: { customerId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
  }

  async deleteNote(id: string) {
    return prisma.customerNote.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  // --- Customer References ---
  async createReference(data: Prisma.CustomerReferenceUncheckedCreateInput) {
    return prisma.customerReference.create({
      data,
    });
  }

  // --- Customer Documents ---
  async createDocument(data: Prisma.CustomerDocumentUncheckedCreateInput) {
    return prisma.customerDocument.create({
      data,
    });
  }

  // --- Customer Timeline ---
  async createTimelineEvent(data: Prisma.CustomerTimelineUncheckedCreateInput) {
    return prisma.customerTimeline.create({
      data,
    });
  }

  async findTimelineEvents(customerId: string) {
    return prisma.customerTimeline.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
    });
  }
}

import { CustomerRepository } from "./customer.repository";
import { ConflictException, NotFoundException, BadRequestException } from "../../utils/api-errors";
import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";
import { eventDispatcher } from "../../events/event-dispatcher";

export class CustomerService {
  private customerRepository = new CustomerRepository();

  private async generateCustomerCode(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `CUS-${year}-`;
    
    // Find highest sequence number for the current year
    const lastCustomer = await prisma.customer.findFirst({
      where: {
        tenantId,
        customerCode: {
          startsWith: prefix,
        },
      },
      orderBy: {
        customerCode: "desc",
      },
    });

    let nextNumber = 1;
    if (lastCustomer) {
      const parts = lastCustomer.customerCode.split("-");
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) {
        nextNumber = lastSeq + 1;
      }
    }

    return `${prefix}${String(nextNumber).padStart(6, "0")}`;
  }

  private async addTimelineEvent(
    customerId: string,
    category: string,
    action: string,
    description: string,
    actor: { userId: string; email: string },
    details?: any
  ) {
    await this.customerRepository.createTimelineEvent({
      customerId,
      category,
      action,
      description,
      actorId: actor.userId,
      actorEmail: actor.email,
      details: details || {},
    });
  }

  private async checkDuplicates(tenantId: string, data: any, excludeCustomerId?: string) {
    if (data.phone) {
      const exist = await this.customerRepository.findByPhone(data.phone, tenantId);
      if (exist && exist.id !== excludeCustomerId) {
        throw new ConflictException("A customer with this phone number already exists.");
      }
    }
    if (data.email) {
      const exist = await this.customerRepository.findByEmail(data.email, tenantId);
      if (exist && exist.id !== excludeCustomerId) {
        throw new ConflictException("A customer with this email address already exists.");
      }
    }
    if (data.aadhaarNumber) {
      const exist = await this.customerRepository.findByAadhaar(data.aadhaarNumber, tenantId);
      if (exist && exist.id !== excludeCustomerId) {
        throw new ConflictException("A customer with this Aadhaar number already exists.");
      }
    }
    if (data.panNumber) {
      const exist = await this.customerRepository.findByPan(data.panNumber, tenantId);
      if (exist && exist.id !== excludeCustomerId) {
        throw new ConflictException("A customer with this PAN number already exists.");
      }
    }
  }

  async createCustomer(
    tenantId: string,
    data: any,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    // If actor is dealer-scoped, force their dealerId
    if (actor.dealerId && actor.role !== "Super Admin") {
      data.dealerId = actor.dealerId;
    }

    // Duplicate detection checks
    await this.checkDuplicates(tenantId, data);

    // Verify dealer exists
    const dealer = await prisma.dealer.findFirst({
      where: { id: data.dealerId, tenantId, deletedAt: null },
    });
    if (!dealer) {
      throw new BadRequestException("The specified dealer does not exist or is suspended.");
    }

    const customerCode = await this.generateCustomerCode(tenantId);
    const initialStatus = data.status || "Lead";

    // Create main customer row
    const customer = await this.customerRepository.create({
      tenantId,
      customerCode,
      dealerId: data.dealerId,
      name: data.name,
      phone: data.phone,
      email: data.email || null,
      city: data.city || null,
      status: initialStatus,
      aadhaarNumber: data.aadhaarNumber || null,
      panNumber: data.panNumber || null,
      createdBy: actor.userId,
    });

    // Backwards-compatible insertion of Live Photo Document
    if (data.photoUrl) {
      await this.customerRepository.createDocument({
        customerId: customer.id,
        documentType: "Live Photo",
        fileUrl: data.photoUrl,
        publicId: data.photoPublicId || null,
        verificationStatus: "verified", // Auto-verify live photo during onboarding
        uploadedBy: actor.userId,
      });
    }

    // Backwards-compatible insertion of Aadhaar / PAN files if present
    if (data.aadhaarUrl) {
      await this.customerRepository.createDocument({
        customerId: customer.id,
        documentType: "Aadhaar",
        fileUrl: data.aadhaarUrl,
        uploadedBy: actor.userId,
      });
    }
    if (data.panUrl) {
      await this.customerRepository.createDocument({
        customerId: customer.id,
        documentType: "PAN",
        fileUrl: data.panUrl,
        uploadedBy: actor.userId,
      });
    }

    // Backwards-compatible insertion of Emergency references
    if (data.referenceName1 || data.referencePhone1) {
      await this.customerRepository.createReference({
        customerId: customer.id,
        name: data.referenceName1 || "Reference 1",
        phone: data.referencePhone1 || "",
        relationship: data.referenceRelation1 || "Other",
        isPrimary: true,
      });
    }
    if (data.referenceName2 || data.referencePhone2) {
      await this.customerRepository.createReference({
        customerId: customer.id,
        name: data.referenceName2 || "Reference 2",
        phone: data.referencePhone2 || "",
        relationship: data.referenceRelation2 || "Other",
        isPrimary: false,
      });
    }

    // Write initial timeline logs
    await this.addTimelineEvent(
      customer.id,
      "PROFILE",
      "customer.created",
      `Customer profile initialized as Lead. Code: ${customerCode}`,
      actor,
      { status: initialStatus }
    );

    if (data.photoUrl) {
      await this.addTimelineEvent(
        customer.id,
        "KYC",
        "kyc.photo_uploaded",
        "KYC Live Photo verification file uploaded successfully.",
        actor
      );
    }

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "customer.created",
        targetId: customer.id,
        category: "customer",
        ipAddress: "127.0.0.1",
        details: { customerCode, name: customer.name },
      },
    });

    const result = await this.getCustomer(customer.id, tenantId);

    await eventDispatcher.publish("customer.registered", {
      tenantId,
      event: "customer.registered",
      module: "CUSTOMER",
      category: "CUSTOMER",
      data: result,
      actor,
    });

    return result;
  }

  async getCustomer(id: string, tenantId: string, userDealerId?: string) {
    const customer = await this.customerRepository.findById(id, tenantId);
    if (!customer) {
      throw new NotFoundException("Customer not found.");
    }

    // Scope check: dealer staffs can only access their own dealer's customers
    if (userDealerId && customer.dealerId !== userDealerId) {
      throw new NotFoundException("Customer not found.");
    }

    // Map relations back to flat fields for backwards compatibility with existing frontend calls
    const livePhoto = customer.documents.find((d) => d.documentType === "Live Photo");
    const ref1 = customer.references.find((r) => r.isPrimary) || customer.references[0];
    const ref2 = customer.references.find((r) => !r.isPrimary && r.id !== ref1?.id) || customer.references[1];

    return {
      ...customer,
      photoUrl: livePhoto?.fileUrl || null,
      photoPublicId: livePhoto?.publicId || null,
      photoUploadedAt: livePhoto?.uploadedAt || null,
      capturedBy: livePhoto?.uploadedBy || null,
      referenceName1: ref1?.name || "",
      referencePhone1: ref1?.phone || "",
      referenceRelation1: ref1?.relationship || "",
      referenceName2: ref2?.name || "",
      referencePhone2: ref2?.phone || "",
      referenceRelation2: ref2?.relationship || "",
    };
  }

  async updateCustomer(
    id: string,
    tenantId: string,
    data: any,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    const customer = await this.getCustomer(id, tenantId, actor.dealerId);

    // Verify uniqueness
    await this.checkDuplicates(tenantId, data, id);

    const updates: any = {};
    if (data.name !== undefined) updates.name = data.name;
    if (data.phone !== undefined) updates.phone = data.phone;
    if (data.email !== undefined) updates.email = data.email || null;
    if (data.city !== undefined) updates.city = data.city;
    if (data.status !== undefined) updates.status = data.status;
    if (data.aadhaarNumber !== undefined) updates.aadhaarNumber = data.aadhaarNumber || null;
    if (data.panNumber !== undefined) updates.panNumber = data.panNumber || null;
    updates.updatedBy = actor.userId;

    const updatedCustomer = await this.customerRepository.update(id, tenantId, updates);

    // Sync Live Photo updates
    if (data.photoUrl !== undefined) {
      // Delete old Live Photo document from relations
      await prisma.customerDocument.deleteMany({
        where: { customerId: id, documentType: "Live Photo" },
      });

      if (data.photoUrl) {
        await this.customerRepository.createDocument({
          customerId: id,
          documentType: "Live Photo",
          fileUrl: data.photoUrl,
          publicId: data.photoPublicId || null,
          verificationStatus: "verified",
          uploadedBy: actor.userId,
        });

        await this.addTimelineEvent(
          id,
          "KYC",
          "kyc.photo_updated",
          "KYC Live Photo document was updated.",
          actor
        );
      }
    }

    // Sync references updates (clear existing and recreate)
    if (
      data.referenceName1 !== undefined ||
      data.referencePhone1 !== undefined ||
      data.referenceName2 !== undefined ||
      data.referencePhone2 !== undefined
    ) {
      await prisma.customerReference.deleteMany({ where: { customerId: id } });

      const name1 = data.referenceName1 !== undefined ? data.referenceName1 : customer.referenceName1;
      const phone1 = data.referencePhone1 !== undefined ? data.referencePhone1 : customer.referencePhone1;
      const rel1 = data.referenceRelation1 !== undefined ? data.referenceRelation1 : customer.referenceRelation1;

      const name2 = data.referenceName2 !== undefined ? data.referenceName2 : customer.referenceName2;
      const phone2 = data.referencePhone2 !== undefined ? data.referencePhone2 : customer.referencePhone2;
      const rel2 = data.referenceRelation2 !== undefined ? data.referenceRelation2 : customer.referenceRelation2;

      if (name1 || phone1) {
        await this.customerRepository.createReference({
          customerId: id,
          name: name1 || "Reference 1",
          phone: phone1 || "",
          relationship: rel1 || "Other",
          isPrimary: true,
        });
      }
      if (name2 || phone2) {
        await this.customerRepository.createReference({
          customerId: id,
          name: name2 || "Reference 2",
          phone: phone2 || "",
          relationship: rel2 || "Other",
          isPrimary: false,
        });
      }
    }

    // Check if status changed
    if (data.status && data.status !== customer.status) {
      await this.addTimelineEvent(
        id,
        "PROFILE",
        "status.changed",
        `Lifecycle status updated from "${customer.status}" to "${data.status}".`,
        actor,
        { oldStatus: customer.status, newStatus: data.status }
      );
    }

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "customer.updated",
        targetId: id,
        category: "customer",
        ipAddress: "127.0.0.1",
        details: { changes: Object.keys(updates) },
      },
    });

    const result = await this.getCustomer(id, tenantId);

    if (data.status === "Blacklisted") {
      await eventDispatcher.publish("customer.blacklisted", {
        tenantId,
        event: "customer.blacklisted",
        module: "CUSTOMER",
        category: "CUSTOMER",
        data: result,
        actor,
      });
    } else {
      await eventDispatcher.publish("customer.updated", {
        tenantId,
        event: "customer.updated",
        module: "CUSTOMER",
        category: "CUSTOMER",
        data: result,
        actor,
      });
    }

    return result;
  }

  async listCustomers(
    tenantId: string,
    queryParams: any,
    userDealerId?: string
  ) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.max(1, parseInt(queryParams.limit, 10) || 10);
    const search = queryParams.search ? String(queryParams.search).trim() : "";
    const status = queryParams.status ? String(queryParams.status).trim() : "";

    const whereClause: Prisma.CustomerWhereInput = {
      tenantId,
      deletedAt: null,
    };

    if (userDealerId) {
      whereClause.dealerId = userDealerId;
    } else if (queryParams.dealerId) {
      whereClause.dealerId = queryParams.dealerId;
    }

    if (status) {
      whereClause.status = status;
    }

    if (search) {
      whereClause.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { customerCode: { contains: search, mode: "insensitive" } },
        { phone: { contains: search } },
        { email: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { aadhaarNumber: { contains: search } },
        { panNumber: { contains: search, mode: "insensitive" } },
      ];
    }

    const total = await this.customerRepository.count(whereClause);
    const rawData = await this.customerRepository.findMany(
      whereClause,
      page,
      limit,
      { createdAt: "desc" }
    );

    // Map each raw data to backwards compatible flat format
    const customers = rawData.map((customer) => {
      const livePhoto = customer.documents.find((d) => d.documentType === "Live Photo");
      const ref1 = customer.references.find((r) => r.isPrimary) || customer.references[0];
      const ref2 = customer.references.find((r) => !r.isPrimary && r.id !== ref1?.id) || customer.references[1];

      return {
        ...customer,
        photoUrl: livePhoto?.fileUrl || null,
        photoPublicId: livePhoto?.publicId || null,
        photoUploadedAt: livePhoto?.uploadedAt || null,
        capturedBy: livePhoto?.uploadedBy || null,
        referenceName1: ref1?.name || "",
        referencePhone1: ref1?.phone || "",
        referenceRelation1: ref1?.relationship || "",
        referenceName2: ref2?.name || "",
        referencePhone2: ref2?.phone || "",
        referenceRelation2: ref2?.relationship || "",
      };
    });

    return {
      customers,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    };
  }

  async deleteCustomer(
    id: string,
    tenantId: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    const customer = await this.getCustomer(id, tenantId, actor.dealerId);

    await this.customerRepository.delete(id);

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "customer.deleted",
        targetId: id,
        category: "customer",
        ipAddress: "127.0.0.1",
        details: { customerCode: customer.customerCode, name: customer.name },
      },
    });
  }

  // --- Timeline Actions ---
  async getCustomerTimeline(id: string, tenantId: string, userDealerId?: string) {
    const customer = await this.getCustomer(id, tenantId, userDealerId);
    const events = await this.customerRepository.findTimelineEvents(id);
    
    return {
      customerCode: customer.customerCode,
      name: customer.name,
      timeline: events.map((e) => ({
        id: e.id,
        category: e.category,
        action: e.action,
        description: e.description,
        timestamp: e.createdAt,
        actorEmail: e.actorEmail,
        details: e.details,
      })),
    };
  }

  // --- Notes Actions ---
  async addCustomerNote(
    customerId: string,
    tenantId: string,
    noteText: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    await this.getCustomer(customerId, tenantId, actor.dealerId);

    const note = await this.customerRepository.createNote({
      customerId,
      note: noteText,
      createdBy: actor.email,
    });

    await this.addTimelineEvent(
      customerId,
      "SYSTEM",
      "note.added",
      `Note added by ${actor.email}.`,
      actor,
      { noteId: note.id }
    );

    return note;
  }

  async getCustomerNotes(customerId: string, tenantId: string, userDealerId?: string) {
    await this.getCustomer(customerId, tenantId, userDealerId);
    return this.customerRepository.findNotes(customerId);
  }

  async deleteCustomerNote(
    customerId: string,
    noteId: string,
    tenantId: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    await this.getCustomer(customerId, tenantId, actor.dealerId);

    const note = await prisma.customerNote.findFirst({
      where: { id: noteId, customerId, deletedAt: null },
    });
    if (!note) {
      throw new NotFoundException("Note not found.");
    }

    await this.customerRepository.deleteNote(noteId);

    await this.addTimelineEvent(
      customerId,
      "SYSTEM",
      "note.deleted",
      `Note deleted by ${actor.email}.`,
      actor,
      { noteId }
    );
  }
}

export const customerService = new CustomerService();

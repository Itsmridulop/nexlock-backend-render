import { LoanRepository } from "./loan.repository";
import { CustomerRepository } from "../customer/customer.repository";
import { ConflictException, NotFoundException, BadRequestException, ForbiddenException } from "../../utils/api-errors";
import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";
import { InterestCalculatorService } from "./interest/interest.strategy";
import { eventDispatcher } from "../../events/event-dispatcher";
import { emiService } from "../emi/emi.service";

export class LoanService {
  private loanRepository = new LoanRepository();
  private customerRepository = new CustomerRepository();

  private async generateLoanCode(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `LON-${year}-`;
    
    // Find highest sequence number for the current year
    const lastLoan = await prisma.loan.findFirst({
      where: {
        tenantId,
        loanCode: {
          startsWith: prefix,
        },
      },
      orderBy: {
        loanCode: "desc",
      },
    });

    let nextNumber = 1;
    if (lastLoan) {
      const parts = lastLoan.loanCode.split("-");
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) {
        nextNumber = lastSeq + 1;
      }
    }

    return `${prefix}${String(nextNumber).padStart(6, "0")}`;
  }

  private async addTimelineEvent(
    loanId: string,
    action: string,
    description: string,
    actor: { userId: string; email: string },
    details?: any,
    category?: string
  ) {
    await this.loanRepository.createTimelineEvent({
      loanId,
      action,
      description,
      category: category || "LOAN",
      actorId: actor.userId,
      actorEmail: actor.email,
      details: details || {},
    });
  }

  async createLoan(
    tenantId: string,
    data: any,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    // If actor is dealer-scoped, force their dealerId
    if (actor.dealerId && actor.role !== "Super Admin") {
      data.dealerId = actor.dealerId;
    }

    // Verify Customer exists and matches scoping
    const customer = await this.customerRepository.findById(data.customerId, tenantId);
    if (!customer) {
      throw new NotFoundException("Customer not found.");
    }
    if (actor.dealerId && customer.dealerId !== actor.dealerId) {
      throw new ForbiddenException("You can only create loans for customers registered under your dealer.");
    }

    // Business Rule: Reject if customer is Blacklisted
    if (customer.status.toLowerCase() === "blacklisted") {
      throw new BadRequestException("This customer is blacklisted and cannot receive a loan.");
    }

    // Business Rule: Customer can only have ONE active loan at a time
    const activeLoan = await prisma.loan.findFirst({
      where: {
        customerId: customer.id,
        tenantId,
        deletedAt: null,
        status: {
          in: ["Approved", "Disbursed", "Active", "Pending Approval"],
        },
      },
    });
    if (activeLoan) {
      throw new ConflictException(`This customer already has an active or pending loan application: ${activeLoan.loanCode}`);
    }

    // Validate calculations using Interest strategy
    const principal = Number(data.principalAmount);
    const downPayment = Number(data.downPayment || 0);
    const financed = Math.max(0, principal - downPayment);
    const calculatedFinanced = Number(data.financedAmount || (principal - downPayment));
    if (Math.abs(financed - calculatedFinanced) > 0.01) {
      throw new BadRequestException(`Financed amount mismatch. Expected: ${financed}, Got: ${calculatedFinanced}`);
    }

    let interestType = "Simple Interest";
    if (data.remarks?.toLowerCase().includes("reducing balance")) {
      interestType = "Reducing Balance";
    } else if (data.remarks?.toLowerCase().includes("zero interest")) {
      interestType = "Zero Interest";
    } else if (data.remarks?.toLowerCase().includes("flat interest")) {
      interestType = "Flat Interest";
    }

    const calculator = InterestCalculatorService.getStrategy(interestType);
    const calcResult = calculator.calculate(financed, Number(data.interestRate || 0), Number(data.tenure));

    if (Math.abs(calcResult.monthlyEmi - Number(data.emiAmount)) > 10.0) {
      throw new BadRequestException(`Calculated EMI mismatch. Expected: ${calcResult.monthlyEmi}, Got: ${data.emiAmount}`);
    }

    const loanCode = await this.generateLoanCode(tenantId);
    const initialStatus = "Draft";

    const loan = await this.loanRepository.create({
      tenantId,
      loanCode,
      customerId: customer.id,
      dealerId: data.dealerId,
      principalAmount: principal,
      downPayment,
      financedAmount: financed,
      interestRate: Number(data.interestRate || 0),
      processingFee: Number(data.processingFee || 0),
      tenure: Number(data.tenure),
      emiAmount: Number(data.emiAmount),
      loanStart: new Date(data.loanStart),
      loanEnd: new Date(data.loanEnd),
      status: initialStatus,
      remarks: data.remarks || null,
      createdBy: actor.userId,
    });

    // Write initial status history log
    await this.loanRepository.createStatusHistory({
      loanId: loan.id,
      previousStatus: null,
      newStatus: initialStatus,
      changedBy: actor.email,
      remarks: "Initial loan draft created.",
    });

    // Phase 2.5 business model: there is no separate loan-approval workflow — the Dealer owns
    // the complete lifecycle, and creating a loan is the only step before device assignment
    // and EMI collection. Generate the EMI schedule immediately (instead of only on an
    // Approved/Active status transition) so a freshly created loan already has installments
    // to apply payments against. Without this, financeService.receiveManualPayment() would
    // find zero EMI rows on a brand-new loan and immediately (and incorrectly) mark it
    // "Completed" on the very first payment, since its "any unpaid EMIs left?" check would
    // vacuously see none.
    try {
      await emiService.generateEmiSchedule(loan.id, tenantId, { userId: actor.userId, email: actor.email });
    } catch (emiErr: any) {
      console.warn(`[LoanService] EMI schedule generation skipped or failed on create: ${emiErr.message}`);
    }

    // Write timeline event
    await this.addTimelineEvent(
      loan.id,
      "Loan Created",
      `Loan application drafted with code: ${loanCode} for principal amount ₹${principal}`,
      actor,
      { principal, status: initialStatus },
      "LOAN"
    );

    // Update customer status to "Loan Pending" if currently "Lead" or "Verified"
    if (customer.status === "Lead" || customer.status === "Verified") {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { status: "Loan Pending" },
      });
      // Log to customer timeline too
      await prisma.customerTimeline.create({
        data: {
          customerId: customer.id,
          category: "LOAN",
          action: "status.changed",
          description: `Status updated to "Loan Pending" following Loan application ${loanCode} creation.`,
          actorId: actor.userId,
          actorEmail: actor.email,
          details: { loanId: loan.id, loanCode },
        },
      });
    }

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "loan.created",
        targetId: loan.id,
        category: "loan",
        ipAddress: "127.0.0.1",
        details: { loanCode, principal },
      },
    });

    const result = await this.getLoan(loan.id, tenantId);

    await eventDispatcher.publish("loan.created", {
      tenantId,
      event: "loan.created",
      module: "LOAN",
      category: "LOAN",
      data: result,
      actor,
    });

    return result;
  }

  async getLoan(id: string, tenantId: string, userDealerId?: string) {
    const loan = await this.loanRepository.findById(id, tenantId);
    if (!loan) {
      throw new NotFoundException("Loan record not found.");
    }

    // Scope check: dealer operators can only access loans under their own dealerId
    if (userDealerId && loan.dealerId !== userDealerId) {
      throw new NotFoundException("Loan record not found.");
    }

    return loan;
  }

  async updateLoan(
    id: string,
    tenantId: string,
    data: any,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    const loan = await this.getLoan(id, tenantId, actor.dealerId);

    // Draft/Pending verification modifications only
    if (loan.status !== "Draft" && loan.status !== "Pending Approval") {
      throw new BadRequestException(`Cannot modify loan details when status is ${loan.status}.`);
    }

    const updates: any = {};
    if (data.principalAmount !== undefined) updates.principalAmount = Number(data.principalAmount);
    if (data.downPayment !== undefined) updates.downPayment = Number(data.downPayment);
    if (data.interestRate !== undefined) updates.interestRate = Number(data.interestRate);
    if (data.processingFee !== undefined) updates.processingFee = Number(data.processingFee);
    if (data.tenure !== undefined) updates.tenure = Number(data.tenure);
    if (data.emiAmount !== undefined) updates.emiAmount = Number(data.emiAmount);
    if (data.loanStart !== undefined) updates.loanStart = new Date(data.loanStart);
    if (data.loanEnd !== undefined) updates.loanEnd = new Date(data.loanEnd);
    if (data.remarks !== undefined) updates.remarks = data.remarks || null;

    if (updates.principalAmount !== undefined || updates.downPayment !== undefined) {
      const principal = updates.principalAmount !== undefined ? updates.principalAmount : Number(loan.principalAmount);
      const down = updates.downPayment !== undefined ? updates.downPayment : Number(loan.downPayment);
      updates.financedAmount = Math.max(0, principal - down);
    }

    updates.updatedBy = actor.userId;

    const updated = await this.loanRepository.update(id, tenantId, updates);

    await this.addTimelineEvent(
      id,
      "Loan Updated",
      "Loan details updated.",
      actor,
      { changes: Object.keys(updates) }
    );

    return updated;
  }

  async listLoans(
    tenantId: string,
    queryParams: any,
    userDealerId?: string
  ) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.max(1, parseInt(queryParams.limit, 10) || 10);
    const search = queryParams.search ? String(queryParams.search).trim() : "";
    const status = queryParams.status ? String(queryParams.status).trim() : "";

    const whereClause: Prisma.LoanWhereInput = {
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
        { loanCode: { contains: search, mode: "insensitive" } },
        { customer: { name: { contains: search, mode: "insensitive" } } },
      ];
    }

    const total = await this.loanRepository.count(whereClause);
    const loans = await this.loanRepository.findMany(
      whereClause,
      page,
      limit,
      { createdAt: "desc" }
    );

    return {
      loans,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    };
  }

  async changeLoanStatus(
    id: string,
    tenantId: string,
    newStatus: string,
    remarks: string | undefined,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    const loan = await this.getLoan(id, tenantId, actor.dealerId);
    const oldStatus = loan.status;

    if (oldStatus === newStatus) {
      return loan;
    }

    // Phase 2.5 business model: the Dealer owns the complete loan lifecycle end-to-end
    // (there is no separate loan-approval workflow, and the Super Admin is not part of the
    // operational flow — only dealer/platform administration). Any actor holding the
    // `loan.write` permission already required by this route (see loan.routes.ts) may
    // transition a loan's status; the state-machine rules below still apply regardless of
    // actor.

    // State transition rules validations
    if (oldStatus === "Completed" || oldStatus === "Cancelled") {
      throw new BadRequestException(`Cannot change status of a terminal loan application (${oldStatus}).`);
    }

    if (newStatus === "Approved" && oldStatus !== "Pending Approval" && oldStatus !== "Draft") {
      throw new BadRequestException("Only Draft or Pending Approval loans can be Approved.");
    }

    if (newStatus === "Active" && oldStatus !== "Approved" && oldStatus !== "Disbursed") {
      throw new BadRequestException("Loans can only become Active once they are Approved or Disbursed.");
    }

    const updated = await this.loanRepository.update(id, tenantId, {
      status: newStatus,
      updatedBy: actor.userId,
    });

    // Record status history logs
    await this.loanRepository.createStatusHistory({
      loanId: id,
      previousStatus: oldStatus,
      newStatus,
      changedBy: actor.email,
      remarks: remarks || `Status transitioned from ${oldStatus} to ${newStatus}.`,
    });

    // Write timeline event log
    await this.addTimelineEvent(
      id,
      "Status Changed",
      `Loan status updated from "${oldStatus}" to "${newStatus}".`,
      actor,
      { oldStatus, newStatus, remarks },
      "APPROVAL"
    );

    // Sync Customer state
    if (newStatus === "Active") {
      await prisma.customer.update({
        where: { id: loan.customerId },
        data: { status: "Loan Active" },
      });
      await prisma.customerTimeline.create({
        data: {
          customerId: loan.customerId,
          category: "LOAN",
          action: "status.changed",
          description: `Customer status updated to "Loan Active" as Loan ${loan.loanCode} is active.`,
          actorId: actor.userId,
          actorEmail: actor.email,
        },
      });
    } else if (newStatus === "Completed") {
      await prisma.customer.update({
        where: { id: loan.customerId },
        data: { status: "Closed" },
      });
      await prisma.customerTimeline.create({
        data: {
          customerId: loan.customerId,
          category: "LOAN",
          action: "status.changed",
          description: `Customer status updated to "Closed" as Loan ${loan.loanCode} was fully paid off.`,
          actorId: actor.userId,
          actorEmail: actor.email,
        },
      });
    } else if (newStatus === "Defaulted") {
      await prisma.customer.update({
        where: { id: loan.customerId },
        data: { status: "Defaulted" },
      });
      await prisma.customerTimeline.create({
        data: {
          customerId: loan.customerId,
          category: "LOAN",
          action: "status.changed",
          description: `Customer status updated to "Defaulted" following Default on Loan ${loan.loanCode}.`,
          actorId: actor.userId,
          actorEmail: actor.email,
        },
      });
    }

    // Automatically generate EMI schedule upon approval or activation
    if (newStatus === "Approved" || newStatus === "Active") {
      try {
        await emiService.generateEmiSchedule(id, tenantId, { userId: actor.userId, email: actor.email });
      } catch (emiErr: any) {
        console.warn(`[LoanService] EMI schedule generation skipped or failed: ${emiErr.message}`);
      }
    }

    // Dispatch Domain Events
    const eventName = `loan.${newStatus.toLowerCase().replace(/\s+/g, "_")}`;
    await eventDispatcher.publish(eventName, {
      tenantId,
      event: eventName,
      module: "LOAN",
      category: "LOAN",
      data: updated,
      actor,
    });

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "loan.status_changed",
        targetId: id,
        category: "loan",
        ipAddress: "127.0.0.1",
        details: { oldStatus, newStatus },
      },
    });

    return this.getLoan(id, tenantId);
  }

  async deleteLoan(
    id: string,
    tenantId: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    const loan = await this.getLoan(id, tenantId, actor.dealerId);

    // Only allow deletion of Draft or Cancelled loans
    if (loan.status !== "Draft" && loan.status !== "Cancelled") {
      throw new BadRequestException("Only Draft or Cancelled loans can be deleted.");
    }

    await this.loanRepository.delete(id);

    // Write audit log
    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: actor.dealerId ? "dealer_staff" : "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "loan.deleted",
        targetId: id,
        category: "loan",
        ipAddress: "127.0.0.1",
        details: { loanCode: loan.loanCode },
      },
    });
  }

  // --- Loan Notes ---
  async addLoanNote(
    loanId: string,
    tenantId: string,
    noteText: string,
    category: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    await this.getLoan(loanId, tenantId, actor.dealerId);

    const note = await this.loanRepository.createNote({
      loanId,
      note: noteText,
      category: category || "GENERAL",
      createdBy: actor.email,
    });

    await this.addTimelineEvent(
      loanId,
      "Note Added",
      `Note added under category ${category || "GENERAL"} by ${actor.email}.`,
      actor,
      { noteId: note.id },
      "LOAN"
    );

    return note;
  }

  async getLoanNotes(loanId: string, tenantId: string, userDealerId?: string) {
    await this.getLoan(loanId, tenantId, userDealerId);
    return this.loanRepository.findNotes(loanId);
  }

  async deleteLoanNote(
    loanId: string,
    noteId: string,
    tenantId: string,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    await this.getLoan(loanId, tenantId, actor.dealerId);

    const note = await prisma.loanNote.findFirst({
      where: { id: noteId, loanId, deletedAt: null },
    });
    if (!note) {
      throw new NotFoundException("Note not found.");
    }

    await this.loanRepository.deleteNote(noteId);

    await this.addTimelineEvent(
      loanId,
      "Note Deleted",
      `Note deleted by ${actor.email}.`,
      actor,
      { noteId }
    );
  }

  // --- Loan Documents ---
  async attachLoanDocument(
    loanId: string,
    tenantId: string,
    docData: any,
    actor: { userId: string; email: string; role: string; dealerId?: string }
  ) {
    await this.getLoan(loanId, tenantId, actor.dealerId);

    const doc = await this.loanRepository.createDocument({
      loanId,
      documentType: docData.documentType,
      fileUrl: docData.fileUrl,
      publicId: docData.publicId || null,
      remarks: docData.remarks || null,
      uploadedBy: actor.email,
    });

    await this.addTimelineEvent(
      loanId,
      "Document Uploaded",
      `Document "${docData.documentType}" uploaded by ${actor.email}.`,
      actor,
      { documentId: doc.id }
    );

    return doc;
  }

  async getLoanDocuments(loanId: string, tenantId: string, userDealerId?: string) {
    await this.getLoan(loanId, tenantId, userDealerId);
    return this.loanRepository.findDocuments(loanId);
  }

  // --- Loan Timeline ---
  async getLoanTimeline(loanId: string, tenantId: string, userDealerId?: string) {
    const loan = await this.getLoan(loanId, tenantId, userDealerId);
    const events = await this.loanRepository.findTimelineEvents(loanId);

    return {
      loanCode: loan.loanCode,
      customerId: loan.customerId,
      timeline: events.map((e) => ({
        id: e.id,
        action: e.action,
        description: e.description,
        timestamp: e.createdAt,
        actorEmail: e.actorEmail,
        details: e.details,
      })),
    };
  }
}

export const loanService = new LoanService();

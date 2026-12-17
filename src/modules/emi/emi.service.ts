import { EmiRepository } from "./emi.repository";
import { InterestCalculatorService } from "../loan/interest/interest.strategy";
import { ConflictException, NotFoundException, BadRequestException, ForbiddenException } from "../../utils/api-errors";
import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";
import { eventDispatcher } from "../../events/event-dispatcher";

export class EmiService {
  private emiRepository = new EmiRepository();

  private async generateEmiCode(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `EMI-${year}-`;

    const lastEmi = await prisma.emi.findFirst({
      where: {
        tenantId,
        emiCode: {
          startsWith: prefix,
        },
      },
      orderBy: {
        emiCode: "desc",
      },
    });

    let nextNumber = 1;
    if (lastEmi) {
      const parts = lastEmi.emiCode.split("-");
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) {
        nextNumber = lastSeq + 1;
      }
    }

    return `${prefix}${String(nextNumber).padStart(6, "0")}`;
  }

  private async addTimelineEvent(
    emiId: string,
    action: string,
    description: string,
    actor: { userId: string; email: string },
    details?: any
  ) {
    await this.emiRepository.createTimelineEvent({
      emiId,
      action,
      description,
      actorId: actor.userId,
      actorEmail: actor.email,
      details: details || {},
    });
  }

  /**
   * Automatically generate the EMI schedule for a loan.
   */
  async generateEmiSchedule(
    loanId: string,
    tenantId: string,
    actor: { userId: string; email: string }
  ) {
    const loan = await prisma.loan.findFirst({
      where: { id: loanId, tenantId, deletedAt: null },
      include: { customer: true },
    });

    if (!loan) {
      throw new NotFoundException("Loan record not found.");
    }

    // Check if schedule already exists
    const existingCount = await this.emiRepository.count({ loanId, tenantId, deletedAt: null });
    if (existingCount > 0) {
      throw new ConflictException("EMI schedule has already been generated for this loan.");
    }

    // Resolve Interest Calculation Strategy
    // Default to Simple Interest. Switch if specified in loan remarks (e.g. "Reducing Balance")
    let interestType = "Simple Interest";
    if (loan.remarks?.toLowerCase().includes("reducing balance")) {
      interestType = "Reducing Balance";
    } else if (loan.remarks?.toLowerCase().includes("zero interest")) {
      interestType = "Zero Interest";
    } else if (loan.remarks?.toLowerCase().includes("flat interest")) {
      interestType = "Flat Interest";
    }

    const calculator = InterestCalculatorService.getStrategy(interestType);
    const calculations = calculator.calculate(
      Number(loan.financedAmount),
      Number(loan.interestRate),
      loan.tenure
    );

    const generatedEmis = [];
    const baseStartDate = new Date(loan.loanStart);

    for (let i = 0; i < calculations.schedule.length; i++) {
      const scheduleItem = calculations.schedule[i];
      const emiCode = await this.generateEmiCode(tenantId);

      // Calculate monthly due date
      const dueDate = new Date(baseStartDate);
      dueDate.setMonth(dueDate.getMonth() + scheduleItem.installmentNumber);

      // Grace Period: 3 days after due date
      const gracePeriodEndDate = new Date(dueDate);
      gracePeriodEndDate.setDate(gracePeriodEndDate.getDate() + 3);

      // Penalty Eligible Date: 4 days after due date
      const penaltyEligibleDate = new Date(dueDate);
      penaltyEligibleDate.setDate(penaltyEligibleDate.getDate() + 4);

      const emi = await this.emiRepository.create({
        tenantId,
        loanId: loan.id,
        emiCode,
        installmentNumber: scheduleItem.installmentNumber,
        dueDate,
        principalComponent: scheduleItem.principalComponent,
        interestComponent: scheduleItem.interestComponent,
        totalAmount: scheduleItem.totalAmount,
        outstandingAmount: scheduleItem.totalAmount,
        gracePeriodEndDate,
        penaltyEligibleDate,
        status: "Upcoming",
        lockEligible: false,
        reminderSent: "Reminder Pending",
        createdBy: actor.userId,
      });

      // Write status history log
      await this.emiRepository.createStatusHistory({
        emiId: emi.id,
        previousStatus: null,
        newStatus: "Upcoming",
        changedBy: actor.email,
        remarks: "EMI installment generated.",
      });

      // Write timeline entry
      await this.addTimelineEvent(
        emi.id,
        "EMI Generated",
        `EMI installment #${scheduleItem.installmentNumber} created with code: ${emiCode}`,
        actor,
        { totalAmount: scheduleItem.totalAmount, dueDate }
      );

      generatedEmis.push(emi);
    }

    // Publish emi.created event
    await eventDispatcher.publish("emi.created", {
      tenantId,
      event: "emi.created",
      module: "EMI",
      category: "EMI",
      data: { loanId, count: generatedEmis.length },
      actor: {
        userId: actor.userId,
        email: actor.email,
      },
    });

    return generatedEmis;
  }

  async getLoanSchedule(loanId: string, tenantId: string, userDealerId?: string) {
    const loan = await prisma.loan.findFirst({
      where: { id: loanId, tenantId, deletedAt: null },
    });
    if (!loan) {
      throw new NotFoundException("Loan record not found.");
    }
    if (userDealerId && loan.dealerId !== userDealerId) {
      throw new ForbiddenException("Unauthorized access to this loan schedule.");
    }

    return prisma.emi.findMany({
      where: { loanId, tenantId, deletedAt: null },
      orderBy: { installmentNumber: "asc" },
    });
  }

  async getEmiDetails(emiId: string, tenantId: string, userDealerId?: string) {
    const emi = await this.emiRepository.findById(emiId, tenantId);
    if (!emi) {
      throw new NotFoundException("EMI installment not found.");
    }
    if (userDealerId && emi.loan.dealerId !== userDealerId) {
      throw new ForbiddenException("Unauthorized access to this installment details.");
    }
    return emi;
  }

  async updateEmi(
    emiId: string,
    tenantId: string,
    updates: any,
    actor: { userId: string; email: string }
  ) {
    const emi = await this.getEmiDetails(emiId, tenantId);
    const oldStatus = emi.status;

    const data: Prisma.EmiUpdateInput = {};
    if (updates.status !== undefined) data.status = updates.status;
    if (updates.outstandingAmount !== undefined) data.outstandingAmount = updates.outstandingAmount;
    if (updates.remarks !== undefined) data.remarks = updates.remarks;

    data.updatedBy = actor.userId;

    const updated = await this.emiRepository.update(emiId, tenantId, data);

    // If status changed, record history & timeline
    if (updates.status && updates.status !== oldStatus) {
      await this.emiRepository.createStatusHistory({
        emiId,
        previousStatus: oldStatus,
        newStatus: updates.status,
        changedBy: actor.email,
        remarks: updates.remarks || `Status updated from ${oldStatus} to ${updates.status}.`,
      });

      await this.addTimelineEvent(
        emiId,
        "Status Updated",
        `EMI status changed from "${oldStatus}" to "${updates.status}".`,
        actor,
        { oldStatus, newStatus: updates.status }
      );

      // Publish event
      await eventDispatcher.publish("emi.updated", {
        tenantId,
        event: "emi.updated",
        module: "EMI",
        category: "EMI",
        data: { emiId, oldStatus, newStatus: updates.status },
        actor: {
          userId: actor.userId,
          email: actor.email,
        },
      });
    }

    return updated;
  }

  async waiveEmi(
    emiId: string,
    tenantId: string,
    remarks: string,
    actor: { userId: string; email: string }
  ) {
    const emi = await this.getEmiDetails(emiId, tenantId);
    if (emi.status === "Paid" || emi.status === "Waived" || emi.status === "Cancelled") {
      throw new BadRequestException(`Cannot waive an EMI installment with status ${emi.status}.`);
    }

    const updated = await this.emiRepository.update(emiId, tenantId, {
      status: "Waived",
      outstandingAmount: 0.0,
      remarks,
      updatedBy: actor.userId,
    });

    await this.emiRepository.createStatusHistory({
      emiId,
      previousStatus: emi.status,
      newStatus: "Waived",
      changedBy: actor.email,
      remarks: remarks || "EMI installment waived by operations admin.",
    });

    await this.addTimelineEvent(
      emiId,
      "EMI Waived",
      `EMI installment #${emi.installmentNumber} was waived. Outstanding set to ₹0.00`,
      actor,
      { previousStatus: emi.status, remarks }
    );

    await eventDispatcher.publish("emi.updated", {
      tenantId,
      event: "emi.updated",
      module: "EMI",
      category: "EMI",
      data: { emiId, oldStatus: emi.status, newStatus: "Waived" },
      actor: {
        userId: actor.userId,
        email: actor.email,
      },
    });

    return updated;
  }

  async cancelEmi(
    emiId: string,
    tenantId: string,
    remarks: string,
    actor: { userId: string; email: string }
  ) {
    const emi = await this.getEmiDetails(emiId, tenantId);
    const updated = await this.emiRepository.update(emiId, tenantId, {
      status: "Cancelled",
      outstandingAmount: 0.0,
      remarks,
      updatedBy: actor.userId,
    });

    await this.emiRepository.createStatusHistory({
      emiId,
      previousStatus: emi.status,
      newStatus: "Cancelled",
      changedBy: actor.email,
      remarks,
    });

    await this.addTimelineEvent(
      emiId,
      "EMI Cancelled",
      `EMI installment #${emi.installmentNumber} was cancelled.`,
      actor,
      { previousStatus: emi.status, remarks }
    );

    return updated;
  }

  async listEmis(
    tenantId: string,
    queryParams: any,
    userDealerId?: string
  ) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.max(1, parseInt(queryParams.limit, 10) || 10);
    const status = queryParams.status ? String(queryParams.status).trim() : "";
    const loanId = queryParams.loanId ? String(queryParams.loanId).trim() : "";

    const whereClause: Prisma.EmiWhereInput = {
      tenantId,
      deletedAt: null,
    };

    if (userDealerId) {
      whereClause.loan = { dealerId: userDealerId };
    } else if (queryParams.dealerId) {
      whereClause.loan = { dealerId: queryParams.dealerId };
    }

    if (status) {
      whereClause.status = status;
    }

    if (loanId) {
      whereClause.loanId = loanId;
    }

    const total = await this.emiRepository.count(whereClause);
    const emis = await this.emiRepository.findMany(whereClause, page, limit);

    return {
      emis,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    };
  }

  // --- Collection Summary for Dashboard ---
  async getCollectionSummary(tenantId: string, userDealerId?: string) {
    const where: Prisma.EmiWhereInput = {
      tenantId,
      deletedAt: null,
    };

    if (userDealerId) {
      where.loan = { dealerId: userDealerId };
    }

    const allEmis = await prisma.emi.findMany({
      where,
      select: {
        status: true,
        totalAmount: true,
        outstandingAmount: true,
        dueDate: true,
      },
    });

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    let upcomingCount = 0;
    let upcomingSum = 0;
    let dueTodayCount = 0;
    let dueTodaySum = 0;
    let overdueCount = 0;
    let overdueSum = 0;
    let gracePeriodCount = 0;
    let gracePeriodSum = 0;
    let totalOutstanding = 0;

    for (const e of allEmis) {
      const outstanding = Number(e.outstandingAmount);
      const total = Number(e.totalAmount);
      totalOutstanding += outstanding;

      if (e.status === "Overdue") {
        overdueCount++;
        overdueSum += outstanding;
      } else if (e.status === "Grace Period") {
        gracePeriodCount++;
        gracePeriodSum += outstanding;
      } else if (e.status === "Due Today") {
        dueTodayCount++;
        dueTodaySum += outstanding;
      } else if (e.status === "Upcoming") {
        upcomingCount++;
        upcomingSum += outstanding;
      }
    }

    return {
      upcoming: { count: upcomingCount, amount: upcomingSum },
      dueToday: { count: dueTodayCount, amount: dueTodaySum },
      overdue: { count: overdueCount, amount: overdueSum },
      gracePeriod: { count: gracePeriodCount, amount: gracePeriodSum },
      outstandingAmount: totalOutstanding,
      collectionSummary: {
        totalOutstanding,
        collectedAmount: allEmis.reduce((sum, e) => sum + (e.status === "Paid" ? Number(e.totalAmount) : Number(e.totalAmount) - Number(e.outstandingAmount)), 0),
      },
    };
  }

  // --- EMI Notes ---
  async addEmiNote(
    emiId: string,
    tenantId: string,
    noteText: string,
    category: string,
    actor: { userId: string; email: string }
  ) {
    await this.getEmiDetails(emiId, tenantId);

    const note = await this.emiRepository.createNote({
      emiId,
      note: noteText,
      category: category || "GENERAL",
      createdBy: actor.email,
    });

    await this.addTimelineEvent(
      emiId,
      "Note Added",
      `Note added under category ${category || "GENERAL"} by ${actor.email}.`,
      actor,
      { noteId: note.id }
    );

    return note;
  }

  async getEmiNotes(emiId: string, tenantId: string, userDealerId?: string) {
    await this.getEmiDetails(emiId, tenantId, userDealerId);
    return this.emiRepository.findNotes(emiId);
  }

  async deleteEmiNote(
    emiId: string,
    noteId: string,
    tenantId: string,
    actor: { userId: string; email: string }
  ) {
    await this.getEmiDetails(emiId, tenantId);
    await this.emiRepository.deleteNote(noteId);

    await this.addTimelineEvent(
      emiId,
      "Note Deleted",
      `Note deleted by ${actor.email}.`,
      actor,
      { noteId }
    );
  }

  // --- EMI Timeline ---
  async getEmiTimeline(emiId: string, tenantId: string, userDealerId?: string) {
    const emi = await this.getEmiDetails(emiId, tenantId, userDealerId);
    const events = await prisma.emiTimeline.findMany({
      where: { emiId },
      orderBy: { createdAt: "desc" },
    });

    return {
      emiCode: emi.emiCode,
      installmentNumber: emi.installmentNumber,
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

export const emiService = new EmiService();

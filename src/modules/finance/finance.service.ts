import { prisma } from "../../config/db";
import { ConflictException, NotFoundException, BadRequestException, ForbiddenException } from "../../utils/api-errors";
import { Prisma } from "@prisma/client";
import { eventDispatcher } from "../../events/event-dispatcher";

export class FinanceService {
  /**
   * Centralized calculations for Loan Outstanding and Summary metrics.
   */
  async getLoanSummary(loanId: string, tenantId: string, userDealerId?: string) {
    const loan = await prisma.loan.findFirst({
      where: { id: loanId, tenantId, deletedAt: null },
      include: {
        customer: true,
        dealer: true,
        emis: {
          where: { deletedAt: null },
          orderBy: { installmentNumber: "asc" },
        },
      },
    });

    if (!loan) {
      throw new NotFoundException("Loan record not found.");
    }

    if (userDealerId && loan.dealerId !== userDealerId) {
      throw new ForbiddenException("Unauthorized access to this loan summary.");
    }

    const emis = loan.emis;
    
    // Calculate values
    let totalPaid = 0;
    let outstandingAmount = 0;
    let pendingEmiCount = 0;
    let pendingEmiSum = 0;
    let overdueEmiCount = 0;
    let overdueEmiSum = 0;
    let nextEmi: any = null;

    const now = new Date();

    for (const emi of emis) {
      const totalAmt = Number(emi.totalAmount);
      const outstanding = Number(emi.outstandingAmount);
      const paid = totalAmt - outstanding;
      totalPaid += paid;
      outstandingAmount += outstanding;

      if (emi.status === "Overdue") {
        overdueEmiCount++;
        overdueEmiSum += outstanding;
      } else if (emi.status === "Upcoming" || emi.status === "Due Today" || emi.status === "Grace Period" || emi.status === "Partial Paid") {
        pendingEmiCount++;
        pendingEmiSum += outstanding;
        
        if (!nextEmi && new Date(emi.dueDate) >= now) {
          nextEmi = {
            id: emi.id,
            emiCode: emi.emiCode,
            dueDate: emi.dueDate,
            amount: totalAmt,
            outstandingAmount: outstanding,
            status: emi.status,
          };
        }
      }
    }

    // Principal vs Interest remaining breakdown
    const totalFinanced = Number(loan.financedAmount);
    const pctPrincipal = totalFinanced > 0 ? (totalFinanced / (totalFinanced + Number(loan.emiAmount) * loan.tenure - totalFinanced)) : 0.85; 
    const principalRemaining = Math.max(0, Math.round(outstandingAmount * (pctPrincipal || 0.85) * 100) / 100);
    const interestRemaining = Math.max(0, Math.round((outstandingAmount - principalRemaining) * 100) / 100);

    return {
      loanId: loan.id,
      loanCode: loan.loanCode,
      customerName: loan.customer.name,
      customerCode: loan.customer.customerCode,
      dealerName: loan.dealer.name,
      principalSetup: Number(loan.principalAmount),
      downPayment: Number(loan.downPayment),
      financedAmount: totalFinanced,
      outstandingAmount,
      principalRemaining,
      interestRemaining,
      totalPaid,
      pendingEmi: {
        count: pendingEmiCount,
        amount: pendingEmiSum,
      },
      overdueEmi: {
        count: overdueEmiCount,
        amount: overdueEmiSum,
      },
      nextEmi,
      status: loan.status,
    };
  }

  /**
   * Process manual payments, applying sequential allocation from the oldest due EMI.
   */
  async receiveManualPayment(
    tenantId: string,
    payload: {
      loanId: string;
      amountReceived: number;
      paymentMode: string;
      paymentReference?: string;
      collectionDate?: string;
      collectedBy: string;
      remarks?: string;
    },
    actor: { userId: string; email: string }
  ) {
    const { loanId, amountReceived, paymentMode, paymentReference, collectionDate, collectedBy, remarks } = payload;

    if (amountReceived <= 0) {
      throw new BadRequestException("Amount received must be a positive number.");
    }

    const loan = await prisma.loan.findFirst({
      where: { id: loanId, tenantId, deletedAt: null },
      include: {
        customer: true,
        emis: {
          where: { deletedAt: null, status: { notIn: ["Paid", "Waived", "Cancelled"] } },
          orderBy: { installmentNumber: "asc" },
        },
      },
    });

    if (!loan) {
      throw new NotFoundException("Loan record not found.");
    }

    if (loan.status === "Completed" || loan.status === "Cancelled") {
      throw new BadRequestException(`Cannot receive payments on a ${loan.status} loan.`);
    }

    let remainingReceived = amountReceived;
    const processedPayments = [];
    const paidInstallmentNumbers: number[] = [];

    // Allocate payment sequentially to unpaid EMIs
    for (const emi of loan.emis) {
      if (remainingReceived <= 0) break;

      const outstanding = Number(emi.outstandingAmount);
      const allocated = Math.min(remainingReceived, outstanding);
      remainingReceived = Math.round((remainingReceived - allocated) * 100) / 100;

      const newOutstanding = Math.max(0, Math.round((outstanding - allocated) * 100) / 100);
      const newStatus = newOutstanding === 0 ? "Paid" : "Partial Paid";
      const oldStatus = emi.status;

      // Update EMI status and outstanding amount
      await prisma.emi.update({
        where: { id: emi.id },
        data: {
          outstandingAmount: newOutstanding,
          status: newStatus,
          updatedBy: actor.userId,
        },
      });

      // Log status history
      await prisma.emiStatusHistory.create({
        data: {
          emiId: emi.id,
          previousStatus: oldStatus,
          newStatus,
          changedBy: actor.email,
          remarks: remarks || `Manual payment of ₹${allocated} applied.`,
        },
      });

      // Create EMI Payment record
      const payment = await prisma.emiPayment.create({
        data: {
          tenantId,
          emiId: emi.id,
          loanId: loan.id,
          customerId: loan.customerId,
          amountDue: outstanding,
          amountReceived: allocated,
          balanceAmount: newOutstanding,
          paymentMode: paymentMode || "CASH",
          paymentReference: paymentReference || null,
          paymentSource: "MANUAL",
          paymentStatus: newStatus === "Paid" ? "Paid" : "Partially Paid",
          collectedBy: collectedBy || actor.email,
          receivedAt: collectionDate ? new Date(collectionDate) : new Date(),
          remarks: remarks || null,
        },
      });

      // Log EMI timeline
      await prisma.emiTimeline.create({
        data: {
          emiId: emi.id,
          action: "Payment Received",
          description: `Manual payment of ₹${allocated} received via ${paymentMode}. Reference: ${paymentReference || "N/A"}`,
          actorEmail: actor.email,
          actorId: actor.userId,
          details: { paymentId: payment.id, allocated, paymentMode },
        },
      });

      processedPayments.push(payment);
      paidInstallmentNumbers.push(emi.installmentNumber);
    }

    // Check if loan is now fully completed
    const remainingUnpaidCount = await prisma.emi.count({
      where: {
        loanId,
        tenantId,
        status: { notIn: ["Paid", "Waived", "Cancelled"] },
        deletedAt: null,
      },
    });

    let loanCompleted = false;
    if (remainingUnpaidCount === 0) {
      loanCompleted = true;
      await prisma.loan.update({
        where: { id: loan.id },
        data: {
          status: "Completed",
          updatedBy: actor.userId,
        },
      });

      await prisma.loanStatusHistory.create({
        data: {
          loanId: loan.id,
          previousStatus: loan.status,
          newStatus: "Completed",
          changedBy: actor.email,
          remarks: "Auto-transitioned to Completed after final installment payment.",
        },
      });

      await prisma.loanTimeline.create({
        data: {
          loanId: loan.id,
          action: "Status Changed",
          description: "Loan fully paid off. Status changed to Completed.",
          category: "APPROVAL",
          actorId: actor.userId,
          actorEmail: actor.email,
        },
      });

      // Sync customer status
      await prisma.customer.update({
        where: { id: loan.customerId },
        data: { status: "Closed" },
      });

      await prisma.customerTimeline.create({
        data: {
          customerId: loan.customerId,
          category: "LOAN",
          action: "status.changed",
          description: `Customer status changed to "Closed" as Loan ${loan.loanCode} is fully resolved.`,
          actorId: actor.userId,
          actorEmail: actor.email,
        },
      });
    }

    // Log Loan timeline event
    await prisma.loanTimeline.create({
      data: {
        loanId: loan.id,
        action: "Payment Recorded",
        description: `Manual collection of ₹${amountReceived} recorded. Status: ${loanCompleted ? "Loan Completed" : "Outstanding Decreased"}.`,
        category: "PAYMENT",
        actorId: actor.userId,
        actorEmail: actor.email,
        details: { amountReceived, paymentMode },
      },
    });

    const remainingOutstanding = await prisma.emi.aggregate({
      where: { loanId: loan.id, deletedAt: null },
      _sum: { outstandingAmount: true }
    });
    const outstandingVal = Number(remainingOutstanding._sum.outstandingAmount || 0);

    // Dispatch payment event
    await eventDispatcher.publish("payment.received", {
      tenantId,
      event: "payment.received",
      module: "PAYMENT",
      category: "PAYMENT",
      data: {
        id: loan.id,
        loanId: loan.id,
        amountReceived,
        customerId: loan.customerId,
        installmentNumber: paidInstallmentNumbers.join(", "),
        outstanding: outstandingVal,
      },
      actor: {
        userId: actor.userId,
        email: actor.email,
      },
    });

    return {
      success: true,
      amountReceived,
      allocatedPayments: processedPayments,
      loanCompleted,
    };
  }

  /**
   * Payment Audit Dashboard summary aggregator metrics.
   */
  async getAuditSummary(tenantId: string, dealerId?: string) {
    const baseFilter = dealerId ? { tenantId, dealerId } : { tenantId };
    const baseLoanFilter = dealerId ? { tenantId, dealerId } : { tenantId };

    const totalPayments = await prisma.emiPayment.aggregate({
      where: { ...baseFilter, paymentStatus: "Paid", deletedAt: null },
      _sum: { amountReceived: true },
    });
    const totalCollected = Number(totalPayments._sum.amountReceived || 0);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayPayments = await prisma.emiPayment.aggregate({
      where: { ...baseFilter, paymentStatus: "Paid", receivedAt: { gte: todayStart }, deletedAt: null },
      _sum: { amountReceived: true },
    });
    const todayCollected = Number(todayPayments._sum.amountReceived || 0);

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const weeklyPayments = await prisma.emiPayment.aggregate({
      where: { ...baseFilter, paymentStatus: "Paid", receivedAt: { gte: sevenDaysAgo }, deletedAt: null },
      _sum: { amountReceived: true },
    });
    const weeklyCollected = Number(weeklyPayments._sum.amountReceived || 0);

    const firstDayOfMonth = new Date();
    firstDayOfMonth.setDate(1);
    firstDayOfMonth.setHours(0, 0, 0, 0);
    const monthlyPayments = await prisma.emiPayment.aggregate({
      where: { ...baseFilter, paymentStatus: "Paid", receivedAt: { gte: firstDayOfMonth }, deletedAt: null },
      _sum: { amountReceived: true },
    });
    const monthlyCollected = Number(monthlyPayments._sum.amountReceived || 0);

    const outstandingAgg = await prisma.emi.aggregate({
      where: { loan: baseLoanFilter, deletedAt: null },
      _sum: { outstandingAmount: true },
    });
    const outstanding = Number(outstandingAgg._sum.outstandingAmount || 0);

    const pendingAgg = await prisma.emi.aggregate({
      where: { loan: baseLoanFilter, status: { in: ["Upcoming", "Due Today", "Grace Period", "Partial Paid"] }, deletedAt: null },
      _sum: { outstandingAmount: true },
    });
    const pending = Number(pendingAgg._sum.outstandingAmount || 0);

    const waivedAgg = await prisma.emi.aggregate({
      where: { loan: baseLoanFilter, status: "Waived", deletedAt: null },
      _sum: { totalAmount: true },
    });
    const waived = Number(waivedAgg._sum.totalAmount || 0);

    const penaltyAgg = await prisma.emiPenalty.aggregate({
      where: { emi: { loan: baseLoanFilter }, status: "Paid" },
      _sum: { amount: true },
    });
    const penaltyCollected = Number(penaltyAgg._sum.amount || 0);

    const overdueAgg = await prisma.emi.aggregate({
      where: { loan: baseLoanFilter, status: "Overdue", deletedAt: null },
      _sum: { outstandingAmount: true },
      _count: true,
    });
    const overdueCount = overdueAgg._count || 0;
    const overdueSum = Number(overdueAgg._sum.outstandingAmount || 0);

    const paidPayments = await prisma.emiPayment.findMany({
      where: { ...baseFilter, paymentStatus: "Paid", deletedAt: null },
      include: { emi: true },
    });
    let totalDelayDays = 0;
    let successfulCount = 0;
    paidPayments.forEach((p) => {
      if (p.emi) {
        const due = new Date(p.emi.dueDate).getTime();
        const received = new Date(p.receivedAt).getTime();
        if (received > due) {
          totalDelayDays += Math.round((received - due) / (1000 * 60 * 60 * 24));
        }
        successfulCount++;
      }
    });
    const avgCollectionDelay = successfulCount > 0 ? Math.round(totalDelayDays / successfulCount) : 0;

    const totalEmis = await prisma.emi.count({ where: { loan: baseLoanFilter, deletedAt: null } });
    const paidEmis = await prisma.emi.count({ where: { loan: baseLoanFilter, status: "Paid", deletedAt: null } });
    const collectionSuccessRate = totalEmis > 0 ? Math.round((paidEmis / totalEmis) * 100) : 100;

    const paymentsTimeline = await prisma.emiPayment.findMany({
      where: { ...baseFilter, deletedAt: null },
      include: { customer: true, loan: true },
      orderBy: { receivedAt: "desc" },
      take: 15,
    });

    return {
      totalCollected,
      todayCollected,
      weeklyCollected,
      monthlyCollected,
      outstanding,
      pending,
      waived,
      penaltyCollected,
      overdue: {
        count: overdueCount,
        amount: overdueSum,
      },
      avgCollectionDelay,
      collectionSuccessRate,
      timeline: paymentsTimeline.map((p) => ({
        id: p.id,
        receivedAt: p.receivedAt,
        amount: Number(p.amountReceived),
        customerName: p.customer.name,
        loanCode: p.loan.loanCode,
        paymentMode: p.paymentMode,
      })),
    };
  }

  /**
   * Get payment audit trails list.
   */
  async getPaymentAuditTrails(tenantId: string) {
    return prisma.paymentAuditTrail.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Update manual payment (auditable).
   */
  async updateManualPayment(
    tenantId: string,
    paymentId: string,
    payload: { amountReceived: number; remarks?: string },
    actor: { userId: string; email: string; role: string },
    trace: { requestId?: string; correlationId?: string }
  ) {
    const payment = await prisma.emiPayment.findFirst({
      where: { id: paymentId, tenantId, deletedAt: null },
      include: { emi: true },
    });

    if (!payment) {
      throw new NotFoundException("Payment record not found.");
    }

    const previousValue = {
      amountReceived: Number(payment.amountReceived),
      remarks: payment.remarks,
    };

    const diffAmount = payload.amountReceived - Number(payment.amountReceived);

    // Update EmiPayment
    const updatedPayment = await prisma.emiPayment.update({
      where: { id: paymentId },
      data: {
        amountReceived: payload.amountReceived,
        remarks: payload.remarks || payment.remarks,
      },
    });

    // Adjust EMI outstanding amount
    if (payment.emi && diffAmount !== 0) {
      const emiOutstanding = Number(payment.emi.outstandingAmount);
      const newOutstanding = Math.max(0, emiOutstanding - diffAmount);
      const newStatus = newOutstanding === 0 ? "Paid" : "Partial Paid";

      await prisma.emi.update({
        where: { id: payment.emiId },
        data: {
          outstandingAmount: newOutstanding,
          status: newStatus,
        },
      });
    }

    // Write audit trail
    await prisma.paymentAuditTrail.create({
      data: {
        tenantId,
        paymentId,
        action: "UPDATED",
        previousValue,
        newValue: {
          amountReceived: payload.amountReceived,
          remarks: payload.remarks || payment.remarks,
        },
        userId: actor.userId,
        userEmail: actor.email,
        userRole: actor.role,
        requestId: trace.requestId || null,
        correlationId: trace.correlationId || null,
        reason: payload.remarks || "Payment updated manually",
      },
    });

    return updatedPayment;
  }

  /**
   * Delete manual payment (soft delete, auditable).
   */
  async deleteManualPayment(
    tenantId: string,
    paymentId: string,
    actor: { userId: string; email: string; role: string },
    trace: { requestId?: string; correlationId?: string },
    reason?: string
  ) {
    const payment = await prisma.emiPayment.findFirst({
      where: { id: paymentId, tenantId, deletedAt: null },
      include: { emi: true },
    });

    if (!payment) {
      throw new NotFoundException("Payment record not found.");
    }

    const previousValue = {
      amountReceived: Number(payment.amountReceived),
      paymentStatus: payment.paymentStatus,
    };

    // Soft delete payment record
    await prisma.emiPayment.update({
      where: { id: paymentId },
      data: {
        deletedAt: new Date(),
        paymentStatus: "DELETED",
      },
    });

    // Rollback EMI outstanding amount
    if (payment.emi) {
      const rolledBackOutstanding = Number(payment.emi.outstandingAmount) + Number(payment.amountReceived);
      await prisma.emi.update({
        where: { id: payment.emiId },
        data: {
          outstandingAmount: rolledBackOutstanding,
          status: rolledBackOutstanding >= Number(payment.emi.totalAmount) ? "Upcoming" : "Partial Paid",
        },
      });
    }

    // Write audit trail
    await prisma.paymentAuditTrail.create({
      data: {
        tenantId,
        paymentId,
        action: "DELETED",
        previousValue,
        newValue: {
          paymentStatus: "DELETED",
          deletedAt: new Date(),
        },
        userId: actor.userId,
        userEmail: actor.email,
        userRole: actor.role,
        requestId: trace.requestId || null,
        correlationId: trace.correlationId || null,
        reason: reason || "Payment voided/deleted manually",
      },
    });

    return { success: true };
  }
}

export const financeService = new FinanceService();

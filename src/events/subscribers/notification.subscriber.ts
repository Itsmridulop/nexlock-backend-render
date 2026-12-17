import { prisma } from "../../config/db";
import { communicationService } from "../../services/communication/communication.service";
import { DomainEvent } from "../event-dispatcher";

export class NotificationSubscriber {
  public async handleEvent(event: DomainEvent) {
    console.log(`[NotificationSubscriber] Received event ${event.event} under category ${event.category}`);

    try {
      // 1. Resolve recipients and metadata based on event type
      const recipients = await this.resolveRecipients(event);

      for (const rec of recipients) {
        // Resolve variable mappings for templates
        const variables = await this.resolveVariables(event, rec);

        // Define target navigation action details
        const metadata = {
          module: event.module,
          entityType: event.module, // Default entity type same as module
          entityId: event.data.id || event.data.loanCode || event.data.deviceCode || event.data.customerCode || "",
          action: this.resolveAction(event),
          requestId: event.requestId,
        };

        await communicationService.sendNotification({
          tenantId: event.tenantId,
          event: event.event,
          category: event.category,
          module: event.module,
          priority: this.resolvePriority(event),
          recipient: rec,
          variables,
          link: `/${event.module.toLowerCase()}s`, // Optional fallback link
          metadata,
          requestId: event.requestId,
        });
      }
    } catch (err) {
      console.error(`[NotificationSubscriber] Error processing event ${event.event}:`, err);
    }
  }

  private resolveAction(event: DomainEvent): string {
    if (event.event === "loan.created") return "APPROVE";
    if (event.event === "emi.overdue") return "PAY_NOW";
    if (event.event === "device.status_changed") return "OPEN_DEVICE";
    return "VIEW";
  }

  private resolvePriority(event: DomainEvent): string {
    if (event.event === "emi.overdue" || event.event === "loan.defaulted" || event.event === "dealer.suspended") {
      return "CRITICAL";
    }
    if (event.event === "emi.due_today" || event.event === "customer.blacklisted") {
      return "WARNING";
    }
    return "INFO";
  }

  private async resolveRecipients(event: DomainEvent): Promise<Array<{
    userId?: string;
    staffId?: string;
    customerId?: string;
    email?: string;
    phone?: string;
    pushToken?: string;
  }>> {
    const list: any[] = [];
    const tenantId = event.tenantId;

    // A. Notify Super Admins for system, dealer, device, and loan approvals
    const notifyAdminsEvents = [
      "dealer.created",
      "dealer.suspended",
      "loan.created",
      "loan.approved",
      "loan.completed",
      "loan.defaulted",
      "device.added",
      "payment.received",
    ];

    if (notifyAdminsEvents.includes(event.event)) {
      const admins = await prisma.user.findMany({
        where: { tenantId, status: "active", role: { name: "Super Admin" } },
      });
      for (const admin of admins) {
        list.push({
          userId: admin.id,
          email: admin.email,
          phone: undefined, // SMS disabled for admins by default
          pushToken: "mock-push-token-admin",
        });
      }
    }

    // B. Notify Dealer Users / Staff
    if (event.event.startsWith("dealer.staff") || event.event.startsWith("device") || event.event.startsWith("loan") || event.event.startsWith("emi") || event.event === "payment.received") {
      let dealerId = event.data.dealerId;
      if (!dealerId && event.data.customerId) {
        const cust = await prisma.customer.findUnique({ where: { id: event.data.customerId } });
        dealerId = cust?.dealerId;
      }
      if (!dealerId && event.data.loanId) {
        const ln = await prisma.loan.findUnique({ where: { id: event.data.loanId } });
        dealerId = ln?.dealerId;
      }

      if (dealerId) {
        // Notify Dealer Admin users & staff members in this store
        const staffList = await prisma.dealerStaff.findMany({
          where: { tenantId, dealerId, status: "active" },
        });
        for (const s of staffList) {
          list.push({
            staffId: s.id,
            email: s.email,
            pushToken: "mock-push-token-staff",
          });
        }
      }
    }

    // C. Notify Customers
    const notifyCustomerEvents = [
      "customer.created",
      "loan.approved",
      "loan.completed",
      "emi.reminder",
      "emi.due_today",
      "emi.overdue",
      "payment.received",
    ];

    if (notifyCustomerEvents.includes(event.event)) {
      let customerId = event.data.customerId || event.data.id;
      if (!customerId && event.data.loanId) {
        const ln = await prisma.loan.findUnique({ where: { id: event.data.loanId } });
        customerId = ln?.customerId;
      }

      if (customerId) {
        const customer = await prisma.customer.findUnique({ where: { id: customerId } });
        if (customer) {
          list.push({
            customerId: customer.id,
            email: customer.email || undefined,
            phone: customer.phone,
            pushToken: "mock-push-token-customer",
          });
        }
      }
    }

    return list;
  }

  private async resolveVariables(event: DomainEvent, recipient: any): Promise<Record<string, any>> {
    const vars: Record<string, any> = {
      customerName: "Customer",
      loanCode: "N/A",
      financedAmount: "0",
      dealerName: "Store",
      dealerCode: "N/A",
      emiAmount: "0",
      dueDate: "N/A",
      amount: "0",
      installmentNumber: "0",
      deviceCode: "N/A",
      serialNumber: "N/A",
    };

    try {
      // 1. Resolve Customer name
      let customerId = event.data.customerId || (event.module === "CUSTOMER" ? event.data.id : null);
      if (!customerId && event.data.loanId) {
        const ln = await prisma.loan.findUnique({ where: { id: event.data.loanId } });
        customerId = ln?.customerId;
      }
      if (customerId) {
        const cust = await prisma.customer.findUnique({ where: { id: customerId } });
        if (cust) {
          vars.customerName = cust.name;
          vars.customerCode = cust.customerCode;
        }
      }

      // 2. Resolve Loan particulars
      let loanId = event.data.loanId || (event.module === "LOAN" ? event.data.id : null);
      if (loanId) {
        const ln = await prisma.loan.findUnique({ where: { id: loanId } });
        if (ln) {
          vars.loanCode = ln.loanCode;
          vars.financedAmount = `₹${ln.financedAmount.toLocaleString()}`;
          vars.emiAmount = `₹${ln.emiAmount.toLocaleString()}`;
        }
      }

      // 3. Resolve Dealer particulars
      let dealerId = event.data.dealerId || (event.module === "DEALER" ? event.data.id : null);
      if (dealerId) {
        const dlr = await prisma.dealer.findUnique({ where: { id: dealerId } });
        if (dlr) {
          vars.dealerName = dlr.name;
          vars.dealerCode = dlr.code;
        }
      }

      // 4. Resolve EMI specifics
      if (event.module === "EMI" || event.event.startsWith("emi")) {
        const emi = event.data;
        vars.emiAmount = `₹${(emi.emiAmount || emi.totalAmount || 0).toLocaleString()}`;
        vars.dueDate = emi.dueDate ? new Date(emi.dueDate).toLocaleDateString("en-IN") : "N/A";
      }

      // 5. Resolve Payment specifics
      if (event.event === "payment.received") {
        vars.amount = `₹${(event.data.amountReceived || event.data.amount || 0).toLocaleString()}`;
        vars.installmentNumber = String(event.data.installmentNumber || "N/A");
        vars.outstanding = `₹${(event.data.outstanding ?? 0).toLocaleString()}`;
      }

      // 6. Resolve Device specifics
      if (event.module === "DEVICE") {
        vars.deviceCode = event.data.deviceCode || "N/A";
        vars.serialNumber = event.data.serialNumber || "N/A";
      }
    } catch (err) {
      console.error("[NotificationSubscriber] Error building template variables:", err);
    }

    return vars;
  }
}

export const notificationSubscriber = new NotificationSubscriber();

import { prisma } from "../../config/db";
import { mockEmailProvider, mockSmsProvider, mockPushProvider } from "./mock.providers";

export class CommunicationService {
  private static instance: CommunicationService;

  private constructor() {}

  public static getInstance(): CommunicationService {
    if (!CommunicationService.instance) {
      CommunicationService.instance = new CommunicationService();
    }
    return CommunicationService.instance;
  }

  /**
   * Simple template variable replacer
   */
  public renderTemplate(content: string, variables: Record<string, any>): string {
    let rendered = content;
    for (const [key, val] of Object.entries(variables)) {
      const placeholder = new RegExp(`{{\\s*${key}\\s*}}`, "g");
      rendered = rendered.replace(placeholder, val !== null && val !== undefined ? String(val) : "");
    }
    return rendered;
  }

  /**
   * Resolve notification preferences based on recipient type, role, and event type.
   */
  public async getPreferences(
    tenantId: string,
    recipient: { userId?: string; staffId?: string; customerId?: string }
  ) {
    const event = "transactional"; // Default event category type

    // 1. Fetch DB preferences
    let dbPref = null;
    if (recipient.userId) {
      dbPref = await prisma.notificationPreference.findUnique({
        where: { unique_user_preference: { tenantId, userId: recipient.userId, event } },
      });
    } else if (recipient.staffId) {
      dbPref = await prisma.notificationPreference.findUnique({
        where: { unique_staff_preference: { tenantId, staffId: recipient.staffId, event } },
      });
    } else if (recipient.customerId) {
      dbPref = await prisma.notificationPreference.findUnique({
        where: { unique_customer_preference: { tenantId, customerId: recipient.customerId, event } },
      });
    }

    if (dbPref) {
      return {
        email: dbPref.email,
        sms: dbPref.sms,
        push: dbPref.push,
        inApp: dbPref.inApp,
      };
    }

    // 2. Default preferences based on recipient type & role
    if (recipient.userId) {
      const userObj = await prisma.user.findUnique({
        where: { id: recipient.userId },
        include: { role: true },
      });

      const isSuperAdmin = userObj?.role?.name === "Super Admin";
      return {
        email: true, // Super Admin & Dealer Admin get email
        sms: false,  // SMS disabled for Admins
        push: true,
        inApp: true,
      };
    }

    if (recipient.staffId) {
      return {
        email: true,
        sms: false,
        push: true,
        inApp: true,
      };
    }

    if (recipient.customerId) {
      return {
        email: false, // Email optional/disabled for customer by default
        sms: true,    // SMS enabled for customer
        push: true,
        inApp: true,
      };
    }

    // Default safety fallback
    return {
      email: true,
      sms: false,
      push: true,
      inApp: true,
    };
  }

  /**
   * Trigger the complete notification flow.
   */
  public async sendNotification(params: {
    tenantId: string;
    event: string;
    category: string;
    module: string;
    priority?: string;
    recipient: {
      userId?: string;
      staffId?: string;
      customerId?: string;
      email?: string;
      phone?: string;
      pushToken?: string;
    };
    variables: Record<string, any>;
    link?: string;
    metadata?: any;
    requestId?: string;
  }) {
    const { tenantId, event, category, module, recipient, variables, link, metadata, requestId } = params;
    const priority = params.priority || "INFO";

    // 1. Resolve Preferences
    const prefs = await this.getPreferences(tenantId, {
      userId: recipient.userId,
      staffId: recipient.staffId,
      customerId: recipient.customerId,
    });

    // Marketing check: if category is MARKETING, verify explicit preferences (opt-in is false by default)
    if (category === "MARKETING") {
      // By default, marketing is disabled for all users
      // Let's force them to be false unless explicitly overridden in preferences
      const dbPref = await prisma.notificationPreference.findFirst({
        where: {
          tenantId,
          userId: recipient.userId || undefined,
          staffId: recipient.staffId || undefined,
          customerId: recipient.customerId || undefined,
          event: "marketing",
        },
      });

      if (!dbPref) {
        prefs.email = false;
        prefs.sms = false;
        prefs.push = false;
        prefs.inApp = false;
      } else {
        prefs.email = dbPref.email;
        prefs.sms = dbPref.sms;
        prefs.push = dbPref.push;
        prefs.inApp = dbPref.inApp;
      }
    }

    // 2. Fetch Templates for the event
    const dbTemplates = await prisma.notificationTemplate.findMany({
      where: { tenantId, event },
    });

    // Render templates
    let resolvedInApp = dbTemplates.find((t) => t.channel === "in_app");
    let resolvedEmail = dbTemplates.find((t) => t.channel === "email");
    let resolvedSms = dbTemplates.find((t) => t.channel === "sms");
    let resolvedPush = dbTemplates.find((t) => t.channel === "push");

    // Fallback templates for loan.completed
    if (event === "loan.completed") {
      if (!resolvedInApp) {
        resolvedInApp = {
          subject: "Loan Completed - Device Released",
          content: "Congratulations {{customerName}}! Your loan {{loanCode}} has been successfully completed. Your device has been released from finance protection. You may now safely uninstall the NexLock application.",
          channel: "in_app",
        } as any;
      }
      if (!resolvedEmail) {
        resolvedEmail = {
          subject: "Loan Completion Notice - Device Released",
          content: "Dear {{customerName}},\n\nCongratulations! Your loan {{loanCode}} has been successfully paid in full. Your device has been released. Thank you for choosing NexLock.\n\nBest regards,\nNexLock Team",
          channel: "email",
        } as any;
      }
      if (!resolvedSms) {
        resolvedSms = {
          content: "Congratulations {{customerName}}! Your loan {{loanCode}} has been successfully paid. Your device has been released.",
          channel: "sms",
        } as any;
      }
      if (!resolvedPush) {
        resolvedPush = {
          subject: "Loan Completed",
          content: "Your loan {{loanCode}} is fully paid off. Device released successfully.",
          channel: "push",
        } as any;
      }
    }
    
    // Override/Enrich templates for payment.received to ensure detailed information
    if (event === "payment.received") {
      const subject = "Payment Received - {{customerName}} ({{loanCode}})";
      const content = "Success! Received payment of {{amount}} from {{customerName}} for EMI installment #{{installmentNumber}} of loan {{loanCode}}. Remaining outstanding: {{outstanding}}.";

      if (resolvedInApp) {
        resolvedInApp.subject = subject;
        resolvedInApp.content = content;
      } else {
        resolvedInApp = {
          subject,
          content,
          channel: "in_app",
        } as any;
      }

      if (resolvedEmail) {
        resolvedEmail.subject = subject;
        resolvedEmail.content = content;
      } else {
        resolvedEmail = {
          subject,
          content,
          channel: "email",
        } as any;
      }

      if (resolvedPush) {
        resolvedPush.subject = subject;
        resolvedPush.content = content;
      } else {
        resolvedPush = {
          subject,
          content,
          channel: "push",
        } as any;
      }

      if (resolvedSms) {
        resolvedSms.content = "Payment of {{amount}} received for loan {{loanCode}} (Inst #{{installmentNumber}}). Outstanding: {{outstanding}}.";
      } else {
        resolvedSms = {
          content: "Payment of {{amount}} received for loan {{loanCode}} (Inst #{{installmentNumber}}). Outstanding: {{outstanding}}.",
          channel: "sms",
        } as any;
      }
    }

    // 3. Process In-App Channel
    let inAppNotification = null;
    if (prefs.inApp && resolvedInApp) {
      const renderedContent = this.renderTemplate(resolvedInApp.content, variables);
      const renderedSubject = resolvedInApp.subject
        ? this.renderTemplate(resolvedInApp.subject, variables)
        : "Alert";

      inAppNotification = await prisma.notification.create({
        data: {
          tenantId,
          userId: recipient.userId || null,
          staffId: recipient.staffId || null,
          customerId: recipient.customerId || null,
          recipientType: recipient.userId ? "USER" : (recipient.staffId ? "DEALER_STAFF" : "CUSTOMER"),
          module,
          event,
          category,
          priority,
          title: renderedSubject,
          content: renderedContent,
          link: link || null,
          metadata: metadata || null,
        },
      });
    }

    // 4. Process Outbound Channel Queueing
    // Helper to queue outbound channel message
    const queueChannel = async (channel: string, address: string, subject: string | null, body: string) => {
      const qItem = await prisma.notificationQueue.create({
        data: {
          tenantId,
          recipientType: recipient.userId ? "USER" : (recipient.staffId ? "DEALER_STAFF" : "CUSTOMER"),
          recipientId: recipient.userId || recipient.staffId || recipient.customerId || "SYSTEM",
          recipientAddress: address,
          channel,
          subject,
          content: body,
          status: "PENDING",
        },
      });

      // Attempt async worker dispatch
      // In production, BullMQ will pick this up. If Redis is down, we trigger mock local processing immediately.
      const { queueManager } = require("../../jobs/queue.manager");
      queueManager.getInstance().enqueueOutboundNotification(qItem.id).catch((err: any) => {
        console.error(`[CommunicationService] Failed to enqueue job for channel ${channel}:`, err);
      });
    };

    // Queue Email
    if (prefs.email && resolvedEmail && recipient.email) {
      const body = this.renderTemplate(resolvedEmail.content, variables);
      const subject = resolvedEmail.subject ? this.renderTemplate(resolvedEmail.subject, variables) : "NexLock Alert";
      await queueChannel("email", recipient.email, subject, body);
    }

    // Queue SMS
    if (prefs.sms && resolvedSms && recipient.phone) {
      const body = this.renderTemplate(resolvedSms.content, variables);
      await queueChannel("sms", recipient.phone, null, body);
    }

    // Queue Push
    if (prefs.push && resolvedPush && recipient.pushToken) {
      const body = this.renderTemplate(resolvedPush.content, variables);
      const subject = resolvedPush.subject ? this.renderTemplate(resolvedPush.subject, variables) : "NexLock Alert";
      await queueChannel("push", recipient.pushToken, subject, body);
    }

    return inAppNotification;
  }
}

export const communicationService = CommunicationService.getInstance();

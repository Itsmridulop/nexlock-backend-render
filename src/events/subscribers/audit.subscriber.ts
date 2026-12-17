import { prisma } from "../../config/db";
import { DomainEvent } from "../event-dispatcher";

export class AuditSubscriber {
  public async handleEvent(event: DomainEvent) {
    try {
      const actorType = event.actor.userId ? "user" : (event.actor.staffId ? "dealer_staff" : "system");
      const actorId = event.actor.userId || event.actor.staffId || "SYSTEM";

      await prisma.auditLog.create({
        data: {
          tenantId: event.tenantId,
          actorType,
          actorId,
          actorEmail: event.actor.email || "system@nexlock.io",
          action: event.event,
          targetId: event.data.id || event.data.code || event.data.loanCode || event.data.deviceCode || event.data.customerCode || "",
          category: event.category.toLowerCase(),
          ipAddress: "127.0.0.1",
          userAgent: "Event Bus Dispatcher",
          requestId: event.requestId || null,
          details: event.data || null,
        },
      });
      console.log(`[AuditSubscriber] Audit log created for event: ${event.event}`);
    } catch (err) {
      console.error(`[AuditSubscriber] Error creating audit log for event ${event.event}:`, err);
    }
  }
}

export const auditSubscriber = new AuditSubscriber();

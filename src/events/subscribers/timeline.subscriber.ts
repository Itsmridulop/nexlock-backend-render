import { prisma } from "../../config/db";
import { DomainEvent } from "../event-dispatcher";

export class TimelineSubscriber {
  public async handleEvent(event: DomainEvent) {
    try {
      const actorType = event.actor.userId ? "user" : (event.actor.staffId ? "dealer_staff" : "system");
      const actorId = event.actor.userId || event.actor.staffId || "SYSTEM";

      // 1. Process Customer Timeline Event
      if (event.category === "CUSTOMER" || event.event.startsWith("customer.")) {
        const customerId = event.data.id || event.data.customerId;
        if (customerId) {
          await prisma.customerTimeline.create({
            data: {
              customerId,
              category: "PROFILE",
              action: event.event,
              description: this.generateTimelineDescription(event),
              actorId,
              actorEmail: event.actor.email || "system@nexlock.io",
            },
          });
          console.log(`[TimelineSubscriber] CustomerTimeline updated for: ${event.event}`);
        }
      }

      // 2. Process Device Timeline & Status History
      if (event.category === "DEVICE" || event.event.startsWith("device.")) {
        const deviceId = event.data.id || event.data.deviceId;
        if (deviceId) {
          await prisma.deviceTimeline.create({
            data: {
              deviceId,
              category: "INVENTORY",
              action: event.event,
              description: this.generateTimelineDescription(event),
              actorId,
              actorEmail: event.actor.email || "system@nexlock.io",
            },
          });

          // If status changed, update status history
          if (event.event === "device.status_changed") {
            await prisma.deviceStatusHistory.create({
              data: {
                deviceId,
                previousStatus: event.data.previousStatus || "Unknown",
                newStatus: event.data.status || "Unknown",
                changedBy: event.actor.email || "SYSTEM",
                reason: event.data.reason || "Status Transition Event",
                remarks: event.data.remarks || null,
              },
            });
          }
          console.log(`[TimelineSubscriber] DeviceTimeline updated for: ${event.event}`);
        }
      }

      // 3. Process Loan Timeline & Status History
      if (event.category === "LOAN" || event.event.startsWith("loan.")) {
        const loanId = event.data.id || event.data.loanId;
        if (loanId) {
          await prisma.loanTimeline.create({
            data: {
              loanId,
              action: event.event,
              description: this.generateTimelineDescription(event),
              actorId,
              actorEmail: event.actor.email || "system@nexlock.io",
            },
          });

          if (event.event === "loan.approved" || event.event === "loan.completed" || event.event === "loan.defaulted") {
            await prisma.loanStatusHistory.create({
              data: {
                loanId,
                previousStatus: "Pending",
                newStatus: event.data.status || "Unknown",
                changedBy: event.actor.email || "SYSTEM",
                remarks: `Transitioned loan status via event: ${event.event}`,
              },
            });
          }
          console.log(`[TimelineSubscriber] LoanTimeline updated for: ${event.event}`);
        }
      }
    } catch (err) {
      console.error(`[TimelineSubscriber] Error processing timeline event ${event.event}:`, err);
    }
  }

  private generateTimelineDescription(event: DomainEvent): string {
    if (event.event === "customer.created") return `Customer profile initialized. Code: ${event.data.customerCode}`;
    if (event.event === "customer.blacklisted") return `Customer blacklisted. Reason: ${event.data.remarks || "N/A"}`;
    if (event.event === "device.assigned") return `Device code ${event.data.deviceCode} assigned to borrower.`;
    if (event.event === "device.released") return `Device code ${event.data.deviceCode} released from financing agreement.`;
    if (event.event === "loan.approved") return `Financing agreement approved for customer.`;
    if (event.event === "loan.completed") return `Financing plan closed. All outstanding payments resolved.`;
    return `Event ${event.event} triggered on module ${event.module}.`;
  }
}

export const timelineSubscriber = new TimelineSubscriber();

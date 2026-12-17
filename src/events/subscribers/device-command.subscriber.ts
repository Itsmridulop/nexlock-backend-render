import { prisma } from "../../config/db";
import { DomainEvent } from "../event-dispatcher";
import { deviceManagementProvider } from "../../modules/device-management/device-management.provider";

export class DeviceCommandSubscriber {
  public async handleEvent(event: DomainEvent) {
    try {
      // 1. Listen for EMI updates to check for Loan completion
      if (event.event === "emi.updated" && ["Paid", "Waived", "Cancelled"].includes(event.data.newStatus)) {
        const emi = await prisma.emi.findUnique({
          where: { id: event.data.emiId },
          include: { loan: true },
        });

        if (emi && emi.loan.status !== "Completed") {
          const unpaidCount = await prisma.emi.count({
            where: {
              loanId: emi.loanId,
              tenantId: event.tenantId,
              status: { notIn: ["Paid", "Waived", "Cancelled"] },
              deletedAt: null,
            },
          });

          if (unpaidCount === 0) {
            console.log(`[DeviceCommandSubscriber] Loan ${emi.loanId} has no unpaid installments. Auto-completing.`);

            // Update loan to completed
            await prisma.loan.update({
              where: { id: emi.loanId },
              data: {
                status: "Completed",
                updatedBy: event.actor.userId || "SYSTEM",
              },
            });

            await prisma.loanStatusHistory.create({
              data: {
                loanId: emi.loanId,
                previousStatus: emi.loan.status,
                newStatus: "Completed",
                changedBy: event.actor.email || "SYSTEM",
                remarks: "Auto-transitioned to Completed after installment settlement.",
              },
            });

            await prisma.loanTimeline.create({
              data: {
                loanId: emi.loanId,
                action: "loan.completed",
                description: "Loan fully paid off. Status changed to Completed.",
                category: "APPROVAL",
                actorId: event.actor.userId || "SYSTEM",
                actorEmail: event.actor.email || "system@nexlock.io",
              },
            });

            // Dispatch loan.completed event
            const { eventDispatcher } = require("../event-dispatcher");
            await eventDispatcher.publish("loan.completed", {
              tenantId: event.tenantId,
              event: "loan.completed",
              module: "LOAN",
              category: "LOAN",
              data: {
                id: emi.loanId,
                loanId: emi.loanId,
                loanCode: emi.loan.loanCode,
                status: "Completed",
              },
              actor: {
                userId: event.actor.userId,
                email: event.actor.email,
              },
              requestId: event.requestId,
              correlationId: event.correlationId,
            });
          }
        }
      }

      // 2. Listen for Loan completion to trigger device release and client notification
      if (event.event === "loan.completed") {
        const loanId = event.data.loanId || event.data.id;
        const tenantId = event.tenantId;

        console.log(`[DeviceCommandSubscriber] Handling loan.completed for loanId: ${loanId}`);

        // Fetch loan to retrieve customer and device details
        const loan = await prisma.loan.findFirst({
          where: { id: loanId, tenantId },
          include: { customer: true },
        });

        if (!loan) {
          console.error(`[DeviceCommandSubscriber] Loan ${loanId} not found.`);
          return;
        }

        // Find the device associated with this customer
        const device = await prisma.device.findFirst({
          where: { customerId: loan.customerId, tenantId, status: { not: "Released" } },
        });

        if (!device) {
          console.log(`[DeviceCommandSubscriber] No active device found for customer ${loan.customerId}`);
          return;
        }

        // Create RELEASE_DEVICE command in DeviceCommand queue
        const command = await prisma.deviceCommand.create({
          data: {
            deviceId: device.id,
            commandType: "RELEASE_DEVICE",
            status: "Pending",
            triggeredBy: event.actor.email || "SYSTEM",
            payload: {
              loanId: loan.id,
              customerId: loan.customerId,
              requestId: event.requestId,
              correlationId: event.correlationId,
            },
          },
        });

        console.log(`[DeviceCommandSubscriber] Created RELEASE_DEVICE command ${command.id} for device ${device.id}`);

        // Policy Synchronization Layer: restrictions are actually lifted on-device by the
        // RELEASE_DEVICE command path, not pushed from here — this call just logs the release
        // intent.
        await deviceManagementProvider.releaseDevice(tenantId, device.id);

        // Device.status is deliberately NOT set to "Released" here — it's ack-gated in
        // command.service.ts#acknowledgeCommand, only once the device actually confirms
        // clearDeviceOwnerApp() succeeded. Setting it optimistically at command-creation time
        // (the previous behavior) meant a device that never received/executed the command —
        // exactly the kind of delivery failure seen in real-hardware testing — would show as
        // "Released" while still fully Device-Owner-managed, which is worse than just stale.

        // Add Device Timeline entries
        await prisma.deviceTimeline.create({
          data: {
            deviceId: device.id,
            category: "LIFECYCLE",
            action: "device.release_initiated",
            description: `Device release initiated: finance contract paid off (Loan ${loan.loanCode}). Awaiting device confirmation.`,
            actorId: event.actor.userId || "SYSTEM",
            actorEmail: event.actor.email || "system@nexlock.io",
          },
        });

        await prisma.deviceTimeline.create({
          data: {
            deviceId: device.id,
            category: "COMMAND",
            action: "command.created",
            description: `Release device command generated with ID ${command.id}. Status: Pending.`,
            actorId: event.actor.userId || "SYSTEM",
            actorEmail: event.actor.email || "system@nexlock.io",
          },
        });

        // Sync customer status
        await prisma.customer.update({
          where: { id: loan.customerId },
          data: { status: "Closed" },
        });
      }
    } catch (err) {
      console.error(`[DeviceCommandSubscriber] Error handling event:`, err);
    }
  }
}

export const deviceCommandSubscriber = new DeviceCommandSubscriber();

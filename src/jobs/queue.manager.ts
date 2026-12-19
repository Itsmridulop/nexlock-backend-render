import { Queue, Worker, Job } from "bullmq";
import Redis from "ioredis";
import { emiService } from "../modules/emi/emi.service";
import { prisma } from "../config/db";
import { mockEmailProvider, mockSmsProvider, mockPushProvider } from "../services/communication/mock.providers";
import { biService } from "../modules/bi/bi.service";

// Redis configuration options from environment
let defaultHost = "127.0.0.1";
let defaultPort = 6380;
if (process.env.REDIS_URL) {
  try {
    const parsed = new URL(process.env.REDIS_URL);
    if (parsed.hostname) defaultHost = parsed.hostname;
    if (parsed.port) defaultPort = parseInt(parsed.port, 10);
  } catch (e) {}
}

const REDIS_HOST = process.env.REDIS_HOST || defaultHost;
const REDIS_PORT = parseInt(process.env.REDIS_PORT || String(defaultPort), 10);

export class QueueManager {
  private static instance: QueueManager;
  private redisConnection: Redis | null = null;
  private isRedisConnected = false;
  private queues: Map<string, Queue> = new Map();
  private workers: Map<string, Worker> = new Map();
  private localSchedulerIntervals: NodeJS.Timeout[] = [];

  private constructor() {}

  public static getInstance(): QueueManager {
    if (!QueueManager.instance) {
      QueueManager.instance = new QueueManager();
    }
    return QueueManager.instance;
  }

  /**
   * Initializes BullMQ queues & workers or falls back to local timers if Redis is offline.
   */
  public async initialize() {
    console.log(`[QueueManager] Initializing connection to Redis at ${REDIS_HOST}:${REDIS_PORT}...`);
    
    try {
      this.redisConnection = new Redis({
        host: REDIS_HOST,
        port: REDIS_PORT,
        maxRetriesPerRequest: null, // Required by BullMQ
        connectTimeout: 2000,
        retryStrategy: (times) => {
          if (times > 2) {
            // Stop retrying to connect to Redis and trigger fallback
            return null;
          }
          return Math.min(times * 100, 1000);
        },
      });

      this.redisConnection.on("error", (err) => {
        if (!this.isRedisConnected) {
          console.warn("[QueueManager] Redis connection failed. Falling back to local offline mock queues.");
          this.startLocalMockQueues();
        }
      });

      this.redisConnection.on("connect", () => {
        console.log("[QueueManager] Successfully connected to Redis. Starting BullMQ workers...");
        this.isRedisConnected = true;
        this.startBullMQ().catch((err) => {
          console.error("[QueueManager] Failed to schedule periodic jobs:", err);
        });
      });
    } catch (err) {
      console.warn("[QueueManager] Redis initialization error. Starting local offline mock queues.", err);
      this.startLocalMockQueues();
    }
  }

  /**
   * Start standard BullMQ structures.
   */
  private async startBullMQ() {
    const connection = {
      host: REDIS_HOST,
      port: REDIS_PORT,
      maxRetriesPerRequest: null,
    };
    const queueNames = [
      "GenerateEMIScheduleJob",
      "DailyEMICheckJob",
      "GracePeriodJob",
      "PenaltyCalculationJob",
      "ReminderPreparationJob",
      "DeviceLockEligibilityJob",
      "NotificationQueueJob",
      "EmailQueueJob",
      "SMSQueueJob",
      "PushQueueJob",
    ];

    for (const name of queueNames) {
      const q = new Queue(name, { connection });
      q.on("error", (err) => {
        // Suppress uncaught ECONNRESET warnings on Queue connection
      });
      this.queues.set(name, q);

      const w = new Worker(
        name,
        async (job: Job) => {
          await this.processJob(job.name, job.data);
        },
        { connection }
      );
      w.on("error", (err) => {
        // Suppress uncaught ECONNRESET warnings on Worker connection
      });
      this.workers.set(name, w);
    }

    // startLocalMockQueues' setInterval was the ONLY thing that ever triggered these job names —
    // nothing here previously enqueued them, so connecting Redis silently stopped EMI/grace-period/
    // device-lock/snapshot/report processing entirely instead of moving it onto BullMQ. Repeatable
    // jobs restore that behavior on the real queue. Same 60s cadence as the local fallback, which
    // that code's own comment flags as "for testing purposes" — worth revisiting for a production
    // interval later, but keeping it unchanged here avoids bundling a behavior change into a fix.
    // NightlyDashboardSnapshotJob and ScheduledReportsJob have no dedicated Queue/Worker above (they
    // were only ever driven by the local-mock interval too) — route all 5 periodic jobs onto the
    // DailyEMICheckJob queue/worker pair already created above. Its worker dispatches on job.name via
    // processJob(), so it handles all five correctly without a second Queue+Worker pair.
    const scheduler = this.queues.get("DailyEMICheckJob")!;
    // Was every 60s for all five: ~15s of full-table work each minute pinned the Render CPU (19 Dec).
    // EMI status is date-based, so 15 min is plenty; the snapshot table is never read, so once a day.
    const FIFTEEN_MIN = 15 * 60 * 1000;
    const periodicJobs: Record<string, number> = {
      DailyEMICheckJob: FIFTEEN_MIN,
      GracePeriodJob: FIFTEEN_MIN,
      DeviceLockEligibilityJob: FIFTEEN_MIN,
      NightlyDashboardSnapshotJob: 24 * 60 * 60 * 1000,
      ScheduledReportsJob: FIFTEEN_MIN,
    };
    // upsertJobScheduler, not queue.add({repeat}) — the older repeat-on-add path produced exactly one
    // run and then silently never re-armed (confirmed live: fired once at connect, nothing on any
    // later tick). upsertJobScheduler is BullMQ's current, actively-maintained mechanism for
    // recurring jobs and is idempotent across restarts/reconnects (same schedulerId keeps one
    // definition, doesn't pile up duplicates each time startBullMQ runs).
    for (const [name, every] of Object.entries(periodicJobs)) {
      await scheduler.upsertJobScheduler(
        `sched-${name}`,
        { every },
        { name, data: {}, opts: { removeOnComplete: true, removeOnFail: 50 } }
      );
    }
  }

  /**
   * Mock background runner if Redis isn't configured/online.
   */
  private startLocalMockQueues() {
    console.log("[QueueManager] Local mock scheduler started. Running periodic jobs...");

    // Run Daily check every 60 seconds (for testing purposes)
    const dailyInterval = setInterval(async () => {
      try {
        await this.processJob("DailyEMICheckJob", {});
        await this.processJob("GracePeriodJob", {});
        await this.processJob("DeviceLockEligibilityJob", {});
        await this.processJob("NightlyDashboardSnapshotJob", {});
        await this.processJob("ScheduledReportsJob", {});
      } catch (err) {
        console.error("[QueueManager] Error running local mock background jobs:", err);
      }
    }, 60000);

    this.localSchedulerIntervals.push(dailyInterval);
  }

  /**
   * Enqueue a pending notification outbound task for processing.
   */
  public async enqueueOutboundNotification(queueId: string) {
    if (this.isRedisConnected) {
      const q = this.queues.get("NotificationQueueJob");
      if (q) {
        await q.add("processOutbound", { queueId }, {
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 1000,
          }
        });
        return;
      }
    }

    // Fallback: asynchronous in-memory processing
    setImmediate(async () => {
      try {
        await this.processOutboundNotification(queueId);
      } catch (err) {
        console.error(`[QueueManager] Offline execution failed for queueId ${queueId}:`, err);
      }
    });
  }

  /**
   * Actual worker implementation for dispatching alerts.
   */
  public async processOutboundNotification(queueId: string) {
    console.log(`[QueueManager] Processing Outbound Queue Item: ${queueId}`);
    
    const item = await prisma.notificationQueue.findUnique({
      where: { id: queueId },
    });

    if (!item || item.status !== "PENDING") {
      return;
    }

    // Set processing
    await prisma.notificationQueue.update({
      where: { id: queueId },
      data: { status: "PROCESSING" },
    });

    let success = false;
    let messageId: string | undefined;
    let errorStr = "";

    try {
      if (item.channel === "email") {
        const res = await mockEmailProvider.send({
          to: item.recipientAddress,
          subject: item.subject || "NexLock Alert",
          body: item.content,
        });
        success = res.success;
        messageId = res.messageId;
        errorStr = res.error || "";
      } else if (item.channel === "sms") {
        const res = await mockSmsProvider.send({
          to: item.recipientAddress,
          message: item.content,
        });
        success = res.success;
        messageId = res.messageId;
        errorStr = res.error || "";
      } else if (item.channel === "push") {
        const res = await mockPushProvider.send({
          token: item.recipientAddress,
          title: item.subject || "NexLock Alert",
          body: item.content,
        });
        success = res.success;
        messageId = res.messageId;
        errorStr = res.error || "";
      }
    } catch (err: any) {
      success = false;
      errorStr = err.message || "Unknown error";
    }

    if (success) {
      // Archive to Log, Remove from Queue
      await prisma.$transaction([
        prisma.notificationLog.create({
          data: {
            tenantId: item.tenantId,
            recipientType: item.recipientType,
            recipientId: item.recipientId,
            recipientAddress: item.recipientAddress,
            channel: item.channel,
            subject: item.subject,
            content: item.content,
            status: "DELIVERED",
            requestId: messageId || null,
          },
        }),
        prisma.notificationQueue.delete({
          where: { id: queueId },
        }),
      ]);
      console.log(`[QueueManager] Outbound notification sent successfully: ${queueId}`);
    } else {
      // Check retries
      const nextCount = item.retryCount + 1;
      if (nextCount >= item.maxRetries) {
        // Move to failure log (Dead Letter Queue)
        await prisma.$transaction([
          prisma.notificationFailure.create({
            data: {
              queueId: item.id,
              channel: item.channel,
              recipientAddress: item.recipientAddress,
              error: errorStr,
              stack: "Max Retries Reached",
            },
          }),
          prisma.notificationLog.create({
            data: {
              tenantId: item.tenantId,
              recipientType: item.recipientType,
              recipientId: item.recipientId,
              recipientAddress: item.recipientAddress,
              channel: item.channel,
              subject: item.subject,
              content: item.content,
              status: "FAILED",
            },
          }),
          prisma.notificationQueue.delete({
            where: { id: queueId },
          }),
        ]);
        console.error(`[QueueManager] Outbound notification failed permanently after ${item.maxRetries} tries: ${queueId}`);
      } else {
        // Put back to PENDING for retry
        await prisma.notificationQueue.update({
          where: { id: queueId },
          data: {
            status: "PENDING",
            retryCount: nextCount,
          },
        });
        console.warn(`[QueueManager] Outbound notification failed, scheduled for retry (${nextCount}/${item.maxRetries}): ${queueId}`);
      }
    }
  }

  /**
   * Central job processing engine.
   */
  private async processJob(jobName: string, data: any) {
    console.log(`[QueueManager] Processing job: ${jobName}`, data);

    switch (jobName) {
      case "GenerateEMIScheduleJob":
        if (data.loanId && data.tenantId && data.actor) {
          await emiService.generateEmiSchedule(data.loanId, data.tenantId, data.actor);
        }
        break;

      case "DailyEMICheckJob":
        await this.runDailyEmiChecks();
        break;

      case "GracePeriodJob":
        await this.runGracePeriodChecks();
        break;

      case "PenaltyCalculationJob":
        // Placeholder strategy implementation
        console.log("[QueueManager] Running PenaltyCalculationJob placeholder.");
        break;

      case "ReminderPreparationJob":
        // Placeholder strategy implementation
        console.log("[QueueManager] Running ReminderPreparationJob placeholder.");
        break;

      case "DeviceLockEligibilityJob":
        await this.runDeviceLockEligibilityChecks();
        break;

      case "NotificationQueueJob":
        if (data.queueId) {
          await this.processOutboundNotification(data.queueId);
        }
        break;

      case "NightlyDashboardSnapshotJob":
        await this.runNightlySnapshotJob();
        break;

      case "ScheduledReportsJob":
        await this.runScheduledReportsJob();
        break;

      default:
        console.warn(`[QueueManager] Unknown job type: ${jobName}`);
    }
  }

  /**
   * Transitions EMIs to Due Today or Overdue.
   */
  private async runDailyEmiChecks() {
    const now = new Date();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    // 1. Find upcoming EMIs due today and update status
    const dueTodayEmis = await prisma.emi.findMany({
      where: {
        status: "Upcoming",
        dueDate: { lte: todayEnd },
        deletedAt: null,
      },
    });

    for (const emi of dueTodayEmis) {
      await prisma.emi.update({
        where: { id: emi.id },
        data: { status: "Due Today" },
      });
      await prisma.emiStatusHistory.create({
        data: {
          emiId: emi.id,
          previousStatus: "Upcoming",
          newStatus: "Due Today",
          changedBy: "SYSTEM",
          remarks: "Daily cron transitioned EMI status to Due Today.",
        },
      });
    }

    if (dueTodayEmis.length > 0) {
      console.log(`[QueueManager] Transitioned ${dueTodayEmis.length} EMIs to Due Today.`);
    }

    // 2. Find due today EMIs that are past due date and transition to Overdue if not paid
    const overdueEmis = await prisma.emi.findMany({
      where: {
        status: { in: ["Due Today", "Upcoming"] },
        dueDate: { lt: now },
        outstandingAmount: { gt: 0.0 },
        deletedAt: null,
      },
    });

    for (const emi of overdueEmis) {
      // Check if past grace period end date
      const gracePeriodExpired = new Date(emi.gracePeriodEndDate) < now;
      const targetStatus = gracePeriodExpired ? "Overdue" : "Grace Period";

      if (emi.status !== targetStatus) {
        await prisma.emi.update({
          where: { id: emi.id },
          data: { status: targetStatus },
        });
        await prisma.emiStatusHistory.create({
          data: {
            emiId: emi.id,
            previousStatus: emi.status,
            newStatus: targetStatus,
            changedBy: "SYSTEM",
            remarks: `Daily cron transitioned EMI status to ${targetStatus}.`,
          },
        });
      }
    }
  }

  private async runGracePeriodChecks() {
    const now = new Date();

    // Transition Grace Period EMIs to Overdue if grace expired
    const expiredGraceEmis = await prisma.emi.findMany({
      where: {
        status: "Grace Period",
        gracePeriodEndDate: { lt: now },
        outstandingAmount: { gt: 0.0 },
        deletedAt: null,
      },
    });

    for (const emi of expiredGraceEmis) {
      await prisma.emi.update({
        where: { id: emi.id },
        data: { status: "Overdue" },
      });
      await prisma.emiStatusHistory.create({
        data: {
          emiId: emi.id,
          previousStatus: "Grace Period",
          newStatus: "Overdue",
          changedBy: "SYSTEM",
          remarks: "Grace period expired. Status transitioned to Overdue.",
        },
      });
    }
  }

  private async runDeviceLockEligibilityChecks() {
    const now = new Date();

    // Mark EMIs lockEligible = true if status is Overdue
    const lockEligibleEmis = await prisma.emi.findMany({
      where: {
        status: "Overdue",
        lockEligible: false,
        deletedAt: null,
      },
    });

    for (const emi of lockEligibleEmis) {
      await prisma.emi.update({
        where: { id: emi.id },
        data: { lockEligible: true },
      });
      
      // Update customer status to Overdue if active
      const loan = await prisma.loan.findFirst({
        where: { id: emi.loanId },
      });
      if (loan) {
        await prisma.customer.update({
          where: { id: loan.customerId },
          data: { status: "Overdue" },
        });
      }
    }
  }

  private async runNightlySnapshotJob() {
    console.log("[QueueManager] Running NightlyDashboardSnapshotJob...");
    const tenants = await prisma.tenant.findMany();
    for (const tenant of tenants) {
      try {
        await biService.runNightlySnapshot(tenant.id);
      } catch (err) {
        console.error(`[QueueManager] Nightly snapshot failed for tenant ${tenant.id}:`, err);
      }
    }
  }

  private async runScheduledReportsJob() {
    console.log("[QueueManager] Running ScheduledReportsJob...");
    try {
      await biService.runScheduledReports();
    } catch (err) {
      console.error("[QueueManager] Scheduled reports execution failed:", err);
    }
  }

  /**
   * Graceful shutdown of workers and intervals.
   */
  public async shutdown() {
    console.log("[QueueManager] Shutting down background workers...");
    
    for (const interval of this.localSchedulerIntervals) {
      clearInterval(interval);
    }

    for (const worker of this.workers.values()) {
      await worker.close();
    }

    if (this.redisConnection) {
      await this.redisConnection.quit();
    }
  }
}

export const queueManager = QueueManager.getInstance();

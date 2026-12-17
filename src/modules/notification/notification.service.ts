import { prisma } from "../../config/db";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";
import { firebaseService } from "../../services/firebase/firebase.service";

export class NotificationService {
  private static instance: NotificationService;

  private constructor() {}

  public static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService();
    }
    return NotificationService.instance;
  }

  /**
   * Fetch paginated list of notifications for the logged in user/staff/customer.
   */
  public async listNotifications(
    tenantId: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string },
    filter: { isRead?: boolean; search?: string; limit?: number; page?: number }
  ) {
    const page = filter.page || 1;
    const limit = filter.limit || 10;
    const skip = (page - 1) * limit;

    const where: any = { tenantId };

    // Apply read filter
    if (filter.isRead !== undefined) {
      where.isRead = filter.isRead;
    }

    // Apply search filter (match title or content)
    if (filter.search) {
      where.OR = [
        { title: { contains: filter.search, mode: "insensitive" } },
        { content: { contains: filter.search, mode: "insensitive" } }
      ];
    }

    // Apply RBAC filters
    if (actor.role === "Super Admin") {
      where.userId = actor.userId;
    } else if (actor.role === "Dealer Admin" || actor.role === "Dealer Staff" || actor.dealerId) {
      // Can see notifications directed to this specific staff member
      // OR directed to any Customer belonging to this dealer
      where.OR = [
        { staffId: actor.userId },
        {
          recipientType: "CUSTOMER",
          customer: { dealerId: actor.dealerId }
        }
      ];
    } else if (actor.customerId) {
      // Customer can only see their own customer notifications
      where.customerId = actor.customerId;
    } else {
      // Default: show user specific notifications
      where.userId = actor.userId;
    }

    const [items, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.notification.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      }
    };
  }

  /**
   * Returns unread count based on active RBAC filters.
   */
  public async getUnreadCount(
    tenantId: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string }
  ) {
    const where: any = { tenantId, isRead: false };

    if (actor.role === "Super Admin") {
      where.userId = actor.userId;
    } else if (actor.role === "Dealer Admin" || actor.role === "Dealer Staff" || actor.dealerId) {
      where.OR = [
        { staffId: actor.userId },
        {
          recipientType: "CUSTOMER",
          customer: { dealerId: actor.dealerId }
        }
      ];
    } else if (actor.customerId) {
      where.customerId = actor.customerId;
    } else {
      where.userId = actor.userId;
    }

    return prisma.notification.count({ where });
  }

  /**
   * Mark a single notification as read.
   */
  public async markAsRead(
    tenantId: string,
    id: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string }
  ) {
    const item = await prisma.notification.findUnique({
      where: { id },
      include: { customer: true }
    });

    if (!item || item.tenantId !== tenantId) {
      throw new NotFoundException("Notification not found");
    }

    // Verify RBAC access before modification
    if (actor.role !== "Super Admin") {
      if (actor.customerId && item.customerId !== actor.customerId) {
        throw new BadRequestException("Unauthorized access to notification");
      }
      if (actor.dealerId && item.staffId !== actor.userId && item.customer?.dealerId !== actor.dealerId) {
        throw new BadRequestException("Unauthorized access to notification");
      }
    }

    return prisma.notification.update({
      where: { id },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
  }

  /**
   * Mark all notifications as read.
   */
  public async markAllAsRead(
    tenantId: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string }
  ) {
    const where: any = { tenantId, isRead: false };

    if (actor.role === "Super Admin") {
      where.userId = actor.userId;
    } else if (actor.role === "Dealer Admin" || actor.role === "Dealer Staff" || actor.dealerId) {
      where.OR = [
        { staffId: actor.userId },
        {
          recipientType: "CUSTOMER",
          customer: { dealerId: actor.dealerId }
        }
      ];
    } else if (actor.customerId) {
      where.customerId = actor.customerId;
    } else {
      where.userId = actor.userId;
    }

    return prisma.notification.updateMany({
      where,
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });
  }

  /**
   * Delete a notification (hard delete).
   */
  public async deleteNotification(
    tenantId: string,
    id: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string }
  ) {
    const item = await prisma.notification.findUnique({
      where: { id },
      include: { customer: true }
    });

    if (!item || item.tenantId !== tenantId) {
      throw new NotFoundException("Notification not found");
    }

    if (actor.role !== "Super Admin") {
      if (actor.customerId && item.customerId !== actor.customerId) {
        throw new BadRequestException("Unauthorized");
      }
      if (actor.dealerId && item.staffId !== actor.userId && item.customer?.dealerId !== actor.dealerId) {
        throw new BadRequestException("Unauthorized");
      }
    }

    return prisma.notification.delete({
      where: { id },
    });
  }

  /**
   * Fetch preferences list.
   */
  public async getPreferences(
    tenantId: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string }
  ) {
    const where: any = { tenantId };
    if (actor.customerId) {
      where.customerId = actor.customerId;
    } else if (actor.dealerId) {
      where.staffId = actor.userId;
    } else {
      where.userId = actor.userId;
    }

    return prisma.notificationPreference.findMany({ where });
  }

  /**
   * Save preference configurations.
   */
  public async updatePreferences(
    tenantId: string,
    actor: { userId: string; role: string; dealerId?: string; customerId?: string },
    preferences: Array<{ event: string; email: boolean; sms: boolean; push: boolean; inApp: boolean }>
  ) {
    const results = [];
    for (const pref of preferences) {
      const data = {
        tenantId,
        userType: actor.customerId ? "CUSTOMER" : (actor.dealerId ? "DEALER_STAFF" : "USER"),
        userId: actor.customerId ? null : (actor.dealerId ? null : actor.userId),
        staffId: actor.dealerId ? actor.userId : null,
        customerId: actor.customerId || null,
        event: pref.event,
        email: pref.email,
        sms: pref.sms,
        push: pref.push,
        inApp: pref.inApp,
      };

      let item;
      if (actor.customerId) {
        item = await prisma.notificationPreference.upsert({
          where: { unique_customer_preference: { tenantId, customerId: actor.customerId, event: pref.event } },
          update: { email: pref.email, sms: pref.sms, push: pref.push, inApp: pref.inApp },
          create: data,
        });
      } else if (actor.dealerId) {
        item = await prisma.notificationPreference.upsert({
          where: { unique_staff_preference: { tenantId, staffId: actor.userId, event: pref.event } },
          update: { email: pref.email, sms: pref.sms, push: pref.push, inApp: pref.inApp },
          create: data,
        });
      } else {
        item = await prisma.notificationPreference.upsert({
          where: { unique_user_preference: { tenantId, userId: actor.userId, event: pref.event } },
          update: { email: pref.email, sms: pref.sms, push: pref.push, inApp: pref.inApp },
          create: data,
        });
      }
      results.push(item);
    }
    return results;
  }

  /**
   * Fetch all templates (Super Admin only).
   */
  public async listTemplates(tenantId: string) {
    return prisma.notificationTemplate.findMany({
      where: { tenantId },
      orderBy: { event: "asc" }
    });
  }

  /**
   * Update template configuration details (Super Admin only).
   */
  public async updateTemplate(tenantId: string, id: string, payload: { subject?: string; content: string }) {
    const item = await prisma.notificationTemplate.findUnique({ where: { id } });
    if (!item || item.tenantId !== tenantId) {
      throw new NotFoundException("Template not found");
    }

    return prisma.notificationTemplate.update({
      where: { id },
      data: {
        subject: payload.subject || null,
        content: payload.content,
      },
    });
  }

  /**
   * Super Admin-composed message to dealer staff — the one path that creates Notification rows
   * outside the usual event-subscriber flow (notification.subscriber.ts), so category defaults
   * to MARKETING to keep it visually/filterably distinct from system-triggered notifications.
   * `target: "ALL"` reaches every active staff member of every active, non-deleted dealer;
   * `target: "DEALERS"` narrows that to the given dealerIds. Uses createMany rather than one
   * create() per staff member since a broadcast can realistically target hundreds of recipients
   * at once and nothing here needs each row's generated id back.
   */
  public async broadcast(
    tenantId: string,
    payload: { title: string; content: string; priority: string; target: "ALL" | "DEALERS"; dealerIds?: string[] }
  ) {
    const staff = await prisma.dealerStaff.findMany({
      where: {
        tenantId,
        status: "active",
        deletedAt: null,
        dealer: {
          status: "active",
          deletedAt: null,
          ...(payload.target === "DEALERS" ? { id: { in: payload.dealerIds ?? [] } } : {}),
        },
      },
      select: { id: true, fcmToken: true },
    });

    if (staff.length === 0) {
      return { recipientCount: 0, pushSentCount: 0 };
    }

    await prisma.notification.createMany({
      data: staff.map((s) => ({
        tenantId,
        staffId: s.id,
        recipientType: "DEALER_STAFF",
        module: "DEALER",
        event: "admin.broadcast",
        category: "MARKETING",
        priority: payload.priority,
        title: payload.title,
        content: payload.content,
      })),
    });

    // Best-effort — the in-app rows above are already committed and are the source of truth
    // (visible in the Notifications screen regardless); push is a convenience on top, not
    // something that should fail the broadcast as a whole if Firebase has a bad moment.
    const fcmTokens = staff.map((s) => s.fcmToken).filter((t): t is string => !!t);
    const pushResult = await firebaseService.sendDealerBroadcast(fcmTokens, payload.title, payload.content);

    return { recipientCount: staff.length, pushSentCount: pushResult.successCount };
  }
}

export const notificationService = NotificationService.getInstance();

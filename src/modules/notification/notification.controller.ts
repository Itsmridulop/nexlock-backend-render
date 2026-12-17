import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { notificationService } from "./notification.service";
import { ApiResponse } from "../../utils/api-response";
import { BadRequestException } from "../../utils/api-errors";

export class NotificationController {
  listNotifications = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    const isRead = req.query.isRead === "true" ? true : (req.query.isRead === "false" ? false : undefined);
    const search = req.query.search ? String(req.query.search) : undefined;
    const page = req.query.page ? parseInt(String(req.query.page), 10) : undefined;
    const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : undefined;

    const result = await notificationService.listNotifications(tenantId, actor, {
      isRead,
      search,
      page,
      limit,
    });

    return ApiResponse.success(res, "Notifications loaded successfully", result);
  };

  getUnreadCount = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    const count = await notificationService.getUnreadCount(tenantId, actor);
    return ApiResponse.success(res, "Unread count loaded successfully", { count });
  };

  markAsRead = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    const item = await notificationService.markAsRead(tenantId, id, actor);
    return ApiResponse.success(res, "Notification marked as read", item);
  };

  markAllAsRead = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    const result = await notificationService.markAllAsRead(tenantId, actor);
    return ApiResponse.success(res, "All notifications marked as read", result);
  };

  deleteNotification = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    await notificationService.deleteNotification(tenantId, id, actor);
    return ApiResponse.success(res, "Notification deleted successfully");
  };

  getPreferences = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    const preferences = await notificationService.getPreferences(tenantId, actor);
    return ApiResponse.success(res, "Preferences loaded successfully", preferences);
  };

  updatePreferences = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      role: req.user!.role,
      dealerId: req.user!.dealerId || undefined,
      customerId: (req.user as any).customerId || undefined,
    };

    if (!Array.isArray(req.body.preferences)) {
      throw new BadRequestException("Preferences array is required.");
    }

    const result = await notificationService.updatePreferences(tenantId, actor, req.body.preferences);
    return ApiResponse.success(res, "Preferences updated successfully", result);
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    if (req.user!.role !== "Super Admin") {
      throw new BadRequestException("Unauthorized template modification");
    }

    const templates = await notificationService.listTemplates(tenantId);
    return ApiResponse.success(res, "Templates loaded successfully", templates);
  };

  updateTemplate = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const { subject, content } = req.body;

    if (req.user!.role !== "Super Admin") {
      throw new BadRequestException("Unauthorized template modification");
    }

    if (!content) {
      throw new BadRequestException("Template content is required.");
    }

    const item = await notificationService.updateTemplate(tenantId, id, { subject, content });
    return ApiResponse.success(res, "Template updated successfully", item);
  };

  broadcast = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;

    if (req.user!.role !== "Super Admin") {
      throw new BadRequestException("Unauthorized — only Super Admin can send broadcast notifications");
    }

    const { title, content, priority, target, dealerIds } = req.body;
    if (!title || !content) {
      throw new BadRequestException("Title and content are required.");
    }
    if (target === "DEALERS" && (!Array.isArray(dealerIds) || dealerIds.length === 0)) {
      throw new BadRequestException("Select at least one dealer when targeting specific dealers.");
    }

    const result = await notificationService.broadcast(tenantId, {
      title,
      content,
      priority: priority || "INFO",
      target: target === "DEALERS" ? "DEALERS" : "ALL",
      dealerIds,
    });
    return ApiResponse.success(res, "Notification sent", result);
  };
}

export const notificationController = new NotificationController();

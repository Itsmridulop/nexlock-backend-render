import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "./auth.middleware";
import { logger } from "../config/logger";
import { prisma } from "../config/db";

interface AuditOptions {
  action: string;
  category: "device" | "loan" | "user" | "dealer" | "payment" | "system";
  getTargetId?: (req: AuthenticatedRequest) => string;
}

export const auditLog = (options: AuditOptions) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    res.on("finish", () => {
      // Only audit successful mutations (2xx statuses)
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const actorId = req.user?.userId || "system";
        const actorEmail = req.user?.email || "system@nexlock.io";
        const targetId = (req as any).targetId || (options.getTargetId ? options.getTargetId(req) : "N/A");
        const ipAddress = req.ip || req.socket?.remoteAddress || "0.0.0.0";
        const tenantId = req.user?.tenantId || "tnt-001";

        const payload = {
          tenantId,
          actorType: req.user ? "user" : "system",
          actorId,
          actorEmail,
          action: options.action,
          targetId,
          category: options.category,
          ipAddress: String(ipAddress),
          userAgent: req.headers["user-agent"] || null,
          requestId: req.id ? String(req.id) : null,
        };

        // Write to database asynchronously
        prisma.auditLog.create({
          data: payload,
        }).catch((err) => {
          logger.error(err, "Failed to write audit log to database");
        });

        logger.info({ audit: payload }, `Audit Log: ${options.action}`);
      }
    });

    next();
  };
};

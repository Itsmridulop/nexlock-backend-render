import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "./auth.middleware";
import { ForbiddenException } from "../utils/api-errors";
import { prisma } from "../config/db";

export const requirePermissions = (requiredPermissions: string[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.user;

    if (!user) {
      return next(new ForbiddenException("Access denied: User context missing"));
    }

    // Super Admin wildcard privilege bypass
    if (user.permissions.includes("*") || user.role === "Super Admin") {
      return next();
    }

    const hasAll = requiredPermissions.every((perm) => user.permissions.includes(perm));
    if (!hasAll) {
      return next(new ForbiddenException("Access denied: Insufficient privileges"));
    }
    next();
  };
};

/**
 * device.lock and device.wipe were seeded in the Permission catalog (see prisma/seed.ts) but
 * never actually enforced anywhere — every device route, including this one, was gated only by
 * the broader device.write. This activates device.lock specifically for LOCK/UNLOCK, while
 * RELEASE_DEVICE (a bigger, inventory-affecting action — clears Device ownership/enrollment)
 * keeps requiring device.write, unchanged from before. Reads commandType directly off the
 * still-unvalidated req.body (this runs before validateRequest in the route chain — see
 * mdm.routes.ts) since only the string value is needed here, not full schema validation.
 */
export const requireCommandPermission = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const commandType = req.body?.commandType;
  const lockTierCommands = [
    "LOCK",
    "UNLOCK",
    "WIFI_BLOCK",
    "WIFI_UNBLOCK",
    "BLUETOOTH_BLOCK",
    "BLUETOOTH_UNBLOCK",
    "WALLPAPER_OVERLAY",
    "WALLPAPER_OVERLAY_CLEAR",
    "ALARM",
    "ALARM_STOP",
  ];
  // Admin-only — re-opening Developer Options is a support override of a security control, not
  // a dealer-facing device action, so this deliberately does NOT fall back to device.write
  // (which dealers hold). Nobody has this permission by default except Super Admin's wildcard
  // bypass in requirePermissions above; grant it explicitly via Roles & Permissions for any
  // other staff role that should be trusted with it.
  const adminOnlyCommands = ["DEV_MODE_ENABLE", "DEV_MODE_DISABLE", "DISABLE_SYNC_SERVICE", "ENABLE_SYNC_SERVICE"];
  const permission = lockTierCommands.includes(commandType)
    ? "device.lock"
    : adminOnlyCommands.includes(commandType)
      ? "device.dev_mode"
      : "device.write";
  return requirePermissions([permission])(req, res, next);
};

/**
 * Gates the /distributor/* routes. Distributor status is a Dealer-level flag, not a per-staff
 * permission grant (see Dealer.isDistributor) — any staff member of a distributor dealer can use
 * these routes, same as any staff member of a regular dealer can use the normal device/customer
 * routes. Loads the flag fresh on every request rather than trusting a JWT claim, since a
 * distributor could be demoted by Admin without every existing session needing to re-login.
 */
export const requireDistributor = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const user = req.user;
  if (!user?.dealerId) {
    return next(new ForbiddenException("Access denied: no dealer context on this session"));
  }

  const dealer = await prisma.dealer.findFirst({
    where: { id: user.dealerId, tenantId: user.tenantId, deletedAt: null },
    select: { isDistributor: true },
  });

  if (!dealer?.isDistributor) {
    return next(new ForbiddenException("Access denied: this dealer is not a distributor"));
  }

  next();
};

export const requireAnyPermission = (allowedPermissions: string[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.user;

    if (!user) {
      return next(new ForbiddenException("Access denied: User context missing"));
    }

    // Super Admin wildcard privilege bypass
    if (user.permissions.includes("*") || user.role === "Super Admin") {
      return next();
    }

    const hasAny = allowedPermissions.some((perm) => user.permissions.includes(perm));

    if (!hasAny) {
      return next(new ForbiddenException("Access denied: Insufficient privileges"));
    }

    next();
  };
};

import { Router } from "express";
import { deviceController } from "../modules/device/device.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";

const router = Router();

// Apply global authentication
router.use(authenticate as any);

// Device Stocking registry route
router.post(
  "/stock",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.stockDevices)
);

// Device Enrollment API (QR code & OTP session generator)
router.post(
  "/enroll",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.enrollDevice)
);

// Device status transition flow
router.post(
  "/:id/status-transition",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.changeStatus)
);

// Device archiving soft delete flow
router.post(
  "/:id/archive",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.archive)
);

router.post(
  "/:id/unarchive",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.unarchive)
);

// Standard Device CRUD endpoints
router.get(
  "/",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.list)
);

// Registered before "/:id" — same single-segment shape, would otherwise be swallowed by it
// (Express matches same-shape routes in registration order).
router.get(
  "/my-usage",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getMyUsage)
);

router.get(
  "/:id",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getOne)
);

router.put(
  "/:id",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.update)
);

router.delete(
  "/:id",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.delete)
);

router.post(
  "/:id/notes",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.addNote)
);

router.delete(
  "/:id/notes/:noteId",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.deleteNote)
);

router.post(
  "/:id/commands",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.triggerCommand)
);

router.post(
  "/:id/send-reminder",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.sendPaymentReminder)
);

router.get(
  "/commands/release/status",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getReleaseStatus)
);

router.post(
  "/commands/release/:id/retry",
  requirePermissions(["device.write"]) as any,
  asyncWrapper(deviceController.retryReleaseCommand)
);

router.get(
  "/commands/release/history",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getReleaseHistory)
);

router.get(
  "/commands/release/:deviceId/timeline",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getReleaseTimeline)
);

router.get(
  "/commands/release/:id",
  requirePermissions(["device.read"]) as any,
  asyncWrapper(deviceController.getReleaseDetails)
);

export default router;

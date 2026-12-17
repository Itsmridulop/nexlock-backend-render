import { Router } from "express";
import { authenticate } from "../../middlewares/auth.middleware";
import { notificationController } from "./notification.controller";
import { asyncWrapper } from "../../utils/async-wrapper";

const router = Router();

// Every handler below is async and can throw (validation errors via BadRequestException, etc.)
// — asyncWrapper forwards that rejection to Express's error middleware via next(err). Without
// it, a throw inside one of these became an unhandled promise rejection, which crashes the
// entire Node process on this version rather than just failing the one request — confirmed live
// when the broadcast handler below first shipped without this wrapper (a validation-error POST
// to it took the whole backend down, twice, repeatably). Every other route file in this codebase
// already uses asyncWrapper; this file was the one gap.
router.get("/", authenticate, asyncWrapper(notificationController.listNotifications));
router.get("/unread-count", authenticate, asyncWrapper(notificationController.getUnreadCount));
router.patch("/:id/read", authenticate, asyncWrapper(notificationController.markAsRead));
router.patch("/read-all", authenticate, asyncWrapper(notificationController.markAllAsRead));
router.delete("/:id", authenticate, asyncWrapper(notificationController.deleteNotification));

// User notification settings preferences
router.get("/preferences", authenticate, asyncWrapper(notificationController.getPreferences));
router.put("/preferences", authenticate, asyncWrapper(notificationController.updatePreferences));

// Notification templates (Super Admin)
router.get("/templates", authenticate, asyncWrapper(notificationController.listTemplates));
router.put("/templates/:id", authenticate, asyncWrapper(notificationController.updateTemplate));

// Compose & send an in-app notification to dealer staff (Super Admin only — role checked in
// the controller, same pattern as the template routes above)
router.post("/broadcast", authenticate, asyncWrapper(notificationController.broadcast));

export default router;

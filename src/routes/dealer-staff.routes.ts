import { Router } from "express";
import { DealerStaffController } from "../modules/dealer-staff/dealer-staff.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { auditLog } from "../middlewares/audit.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  createStaffSchema,
  updateStaffSchema,
  queryStaffSchema,
  resetPasswordSchema,
  staffLoginSchema,
} from "../modules/dealer-staff/dealer-staff.validator";

const router = Router({ mergeParams: true }); // Enable mergeParams to access :dealerId from parent router
const controller = new DealerStaffController();

// Public staff login route
router.post(
  "/login",
  validateRequest({ body: staffLoginSchema }),
  asyncWrapper(controller.login)
);

// Public — the refresh token itself (cookie or body) is the credential, no access token
// required. Was previously entirely missing for dealer-staff sessions (see the model comment
// on DealerStaffRefreshToken in schema.prisma).
router.post("/refresh", asyncWrapper(controller.refresh));
router.post("/logout", asyncWrapper(controller.logout));

router.use(authenticate as any);

// Self-service — any authenticated staff member registers their own push token, no permission
// gate needed since it's always their own row. Placed before "/:id" below out of the same
// caution every other specific-path route in this codebase takes, even though "/me/fcm-token"
// is a distinct two-segment path that wouldn't actually collide with it.
router.patch("/me/fcm-token", asyncWrapper(controller.updateMyFcmToken));

router.get(
  "/",
  requirePermissions(["staff.read"]),
  validateRequest({ query: queryStaffSchema }),
  asyncWrapper(controller.list)
);

router.post(
  "/",
  requirePermissions(["staff.create"]),
  validateRequest({ body: createStaffSchema }),
  auditLog({ action: "staff.create", category: "dealer" }),
  asyncWrapper(controller.create)
);

router.get(
  "/:id",
  requirePermissions(["staff.read"]),
  asyncWrapper(controller.getById)
);

router.put(
  "/:id",
  requirePermissions(["staff.update"]),
  validateRequest({ body: updateStaffSchema }),
  auditLog({ action: "staff.update", category: "dealer" }),
  asyncWrapper(controller.update)
);

router.delete(
  "/:id",
  requirePermissions(["staff.delete"]),
  auditLog({ action: "staff.delete", category: "dealer" }),
  asyncWrapper(controller.delete)
);

router.patch(
  "/:id/deactivate",
  requirePermissions(["staff.deactivate"]),
  auditLog({ action: "staff.deactivate", category: "dealer" }),
  asyncWrapper(controller.deactivate)
);

router.patch(
  "/:id/activate",
  requirePermissions(["staff.activate"]),
  auditLog({ action: "staff.activate", category: "dealer" }),
  asyncWrapper(controller.activate)
);

router.post(
  "/:id/reset-password",
  requirePermissions(["staff.resetPassword"]),
  validateRequest({ body: resetPasswordSchema }),
  auditLog({ action: "staff.resetPassword", category: "dealer" }),
  asyncWrapper(controller.resetPassword)
);

export default router;

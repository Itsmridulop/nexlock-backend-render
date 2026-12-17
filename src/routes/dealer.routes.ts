import { Router } from "express";
import { DealerController } from "../modules/dealer/dealer.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { auditLog } from "../middlewares/audit.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  createDealerSchema,
  updateDealerSchema,
  queryDealerSchema,
  setDistributorStatusSchema,
  setDealerFeaturesSchema,
  setTestAccountStatusSchema,
  setDealerDistributorLinkSchema,
  setDistributorQuotaExclusionSchema,
  setCountPendingAssignedAsQuotaUsedSchema,
} from "../modules/dealer/dealer.validator";
import dealerStaffRoutes from "./dealer-staff.routes";

const router = Router();
const controller = new DealerController();

// Mount nested staff routes
router.use("/:dealerId/staff", dealerStaffRoutes);

// All dealer routes require token authentication
router.use(authenticate as any);

router.get(
  "/",
  requirePermissions(["dealer.read"]),
  validateRequest({ query: queryDealerSchema }),
  asyncWrapper(controller.list)
);

router.post(
  "/",
  requirePermissions(["dealer.create"]),
  validateRequest({ body: createDealerSchema }),
  auditLog({ action: "dealer.create", category: "dealer" }),
  asyncWrapper(controller.create)
);

router.get(
  "/:id",
  requirePermissions(["dealer.read"]),
  asyncWrapper(controller.getById)
);

router.put(
  "/:id",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: updateDealerSchema }),
  auditLog({ action: "dealer.update", category: "dealer" }),
  asyncWrapper(controller.update)
);

router.delete(
  "/:id",
  requirePermissions(["dealer.delete"]),
  auditLog({ action: "dealer.delete", category: "dealer" }),
  asyncWrapper(controller.delete)
);

// Undoes a soft-delete — same permission as delete itself, since there was previously no
// dedicated "restore" permission and no way back from a delete at all.
router.patch(
  "/:id/restore",
  requirePermissions(["dealer.delete"]),
  auditLog({ action: "dealer.restore", category: "dealer" }),
  asyncWrapper(controller.restore)
);

router.patch(
  "/:id/suspend",
  requirePermissions(["dealer.suspend"]),
  auditLog({ action: "dealer.suspend", category: "dealer" }),
  asyncWrapper(controller.suspend)
);

router.patch(
  "/:id/activate",
  requirePermissions(["dealer.activate"]),
  auditLog({ action: "dealer.activate", category: "dealer" }),
  asyncWrapper(controller.activate)
);

router.patch(
  "/:id/distributor-status",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setDistributorStatusSchema }),
  auditLog({ action: "dealer.distributor_status", category: "dealer" }),
  asyncWrapper(controller.setDistributorStatus)
);

router.patch(
  "/:id/distributor-link",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setDealerDistributorLinkSchema }),
  auditLog({ action: "dealer.set_distributor_link", category: "dealer" }),
  asyncWrapper(controller.setDealerDistributorLink)
);

router.patch(
  "/:id/distributor-quota-exclusion",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setDistributorQuotaExclusionSchema }),
  auditLog({ action: "dealer.set_distributor_quota_exclusion", category: "dealer" }),
  asyncWrapper(controller.setDistributorQuotaExclusion)
);

router.patch(
  "/:id/count-pending-assigned-as-quota-used",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setCountPendingAssignedAsQuotaUsedSchema }),
  auditLog({ action: "dealer.set_count_pending_assigned_as_quota_used", category: "dealer" }),
  asyncWrapper(controller.setCountPendingAssignedAsQuotaUsed)
);

router.patch(
  "/:id/features",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setDealerFeaturesSchema }),
  auditLog({ action: "dealer.set_features", category: "dealer" }),
  asyncWrapper(controller.setFeatures)
);

router.patch(
  "/:id/test-account-status",
  requirePermissions(["dealer.update"]),
  validateRequest({ body: setTestAccountStatusSchema }),
  auditLog({ action: "dealer.set_test_account_status", category: "dealer" }),
  asyncWrapper(controller.setTestAccountStatus)
);

export default router;

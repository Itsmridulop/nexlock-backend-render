import { Router } from "express";
import { DistributorController } from "../modules/distributor/distributor.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requireDistributor } from "../middlewares/rbac.middleware";
import { auditLog } from "../middlewares/audit.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import { createConnectorSchema, adjustConnectorQuotaSchema } from "../modules/distributor/distributor.validator";

// A distributor manages their own quota pool and connector dealers with their existing
// DealerStaff login — same unified auth as every other dealer-app route, just gated by the
// Dealer.isDistributor flag (requireDistributor) instead of a granular permission, since
// distributor status is dealer-level, not per-staff.
const router = Router();
const controller = new DistributorController();

router.use(authenticate as any);

// Super-Admin-only, tenant-wide, deliberately mounted BEFORE requireDistributor below — Super
// Admin has no dealerId, so that gate would always reject it. See
// DistributorService.backfillDistributorLinkedAt; the controller checks the role itself.
router.post("/backfill-linked-at", asyncWrapper(controller.backfillLinkedAt));

router.use(requireDistributor as any);

router.get("/summary", asyncWrapper(controller.getSummary));

router.get("/connectors", asyncWrapper(controller.listConnectors));

router.post(
  "/connectors",
  validateRequest({ body: createConnectorSchema }),
  auditLog({ action: "distributor.connector.create", category: "dealer" }),
  asyncWrapper(controller.createConnector)
);

router.patch(
  "/connectors/:id/quota",
  validateRequest({ body: adjustConnectorQuotaSchema }),
  auditLog({ action: "distributor.connector.adjust_quota", category: "dealer" }),
  asyncWrapper(controller.adjustConnectorQuota)
);

router.get("/analytics", asyncWrapper(controller.getAnalytics));

router.get("/billing", asyncWrapper(controller.getBilling));

export default router;

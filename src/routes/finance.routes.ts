import { Router } from "express";
import { financeController } from "../modules/finance/finance.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";

const router = Router();

// Apply global authentication
router.use(authenticate as any);

router.post(
  "/payments",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(financeController.receivePayment)
);

router.put(
  "/payments/:id",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(financeController.updatePayment)
);

router.delete(
  "/payments/:id",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(financeController.deletePayment)
);

router.get(
  "/loans/:id/summary",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(financeController.getSummary)
);

router.get(
  "/audit/summary",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(financeController.getAuditSummary)
);

router.get(
  "/audit/trails",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(financeController.getPaymentAuditTrails)
);

export default router;

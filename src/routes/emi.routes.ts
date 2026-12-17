import { Router } from "express";
import { emiController } from "../modules/emi/emi.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";

const router = Router();

// Apply global authentication
router.use(authenticate as any);

router.post(
  "/generate",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.generateSchedule)
);

router.get(
  "/",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.listEmis)
);

router.get(
  "/summary",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.getCollectionSummary)
);

router.get(
  "/loan/:loanId",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.getLoanSchedule)
);

router.get(
  "/:id",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.getEmiDetails)
);

router.put(
  "/:id",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.updateEmi)
);

router.post(
  "/:id/waive",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.waiveEmi)
);

router.post(
  "/:id/cancel",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.cancelEmi)
);

// --- EMI Notes ---
router.post(
  "/:id/notes",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.addEmiNote)
);

router.get(
  "/:id/notes",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.getEmiNotes)
);

router.delete(
  "/:id/notes/:noteId",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(emiController.deleteEmiNote)
);

// --- EMI Timeline ---
router.get(
  "/:id/timeline",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(emiController.getEmiTimeline)
);

export default router;

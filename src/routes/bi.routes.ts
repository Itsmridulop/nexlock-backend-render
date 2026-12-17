import { Router } from "express";
import { biController } from "../modules/bi/bi.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { asyncWrapper } from "../utils/async-wrapper";

const router = Router();

// All BI endpoints require token authentication
router.use(authenticate as any);

// The trimmed admin panel's dashboard — total dealers, enrolled devices, locked/unlocked/
// released breakdown, recent enrollments with minimal customer fields. Kept separate from
// "/dashboard" below (which still computes the full loan/collections KPI set some other
// caller — e.g. the nightly snapshot job — may still depend on).
router.get("/summary", asyncWrapper(biController.getMinimalSummary));
// Time-bucketed enrollment/dealer-onboarding counts for the Analytics Dashboard — Super Admin
// only (checked inside the controller, no dedicated middleware exists for this).
router.get("/trends", asyncWrapper(biController.getTrends));
router.get("/dashboard", asyncWrapper(biController.getDashboardKpi));
router.get("/analytics/:domain", asyncWrapper(biController.getAnalytics));
router.get("/search", asyncWrapper(biController.universalSearch));

router.get("/saved-views", asyncWrapper(biController.getSavedViews));
router.post("/saved-views", asyncWrapper(biController.saveView));
router.delete("/saved-views/:id", asyncWrapper(biController.deleteSavedView));

router.get("/dashboard/layout", asyncWrapper(biController.getDashboardLayout));
router.post("/dashboard/layout", asyncWrapper(biController.saveDashboardLayout));

router.get("/templates", asyncWrapper(biController.getReportTemplates));
router.post("/templates", asyncWrapper(biController.createReportTemplate));
router.delete("/templates/:id", asyncWrapper(biController.deleteReportTemplate));

router.get("/history/reports", asyncWrapper(biController.getReportHistory));
router.get("/history/exports", asyncWrapper(biController.getExportHistory));

router.get("/reports/:reportType", asyncWrapper(biController.getReport));
router.get("/reports/:reportType/export", asyncWrapper(biController.exportReport));

router.get("/audit-trail", asyncWrapper(biController.getAuditTrail));
router.get("/audit-trail/export", asyncWrapper(biController.exportAuditTrail));

export default router;

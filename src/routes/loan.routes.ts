import { Router } from "express";
import { loanController } from "../modules/loan/loan.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  createLoanSchema,
  updateLoanSchema,
  changeStatusSchema,
  addLoanNoteSchema,
  addLoanDocumentSchema,
} from "../modules/loan/loan.validator";

const router = Router();

router.use(authenticate as any);

router.post(
  "/",
  requirePermissions(["loan.write"]) as any,
  validateRequest({ body: createLoanSchema }),
  asyncWrapper(loanController.create)
);

router.get(
  "/",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(loanController.list)
);

router.get(
  "/:id",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(loanController.getOne)
);

router.put(
  "/:id",
  requirePermissions(["loan.write"]) as any,
  validateRequest({ body: updateLoanSchema }),
  asyncWrapper(loanController.update)
);

router.delete(
  "/:id",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(loanController.delete)
);

router.post(
  "/:id/status",
  requirePermissions(["loan.write"]) as any,
  validateRequest({ body: changeStatusSchema }),
  asyncWrapper(loanController.changeStatus)
);

router.get(
  "/:id/timeline",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(loanController.getTimeline)
);

// --- Notes ---
router.post(
  "/:id/notes",
  requirePermissions(["loan.write"]) as any,
  validateRequest({ body: addLoanNoteSchema }),
  asyncWrapper(loanController.createNote)
);

router.get(
  "/:id/notes",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(loanController.listNotes)
);

router.delete(
  "/:id/notes/:noteId",
  requirePermissions(["loan.write"]) as any,
  asyncWrapper(loanController.deleteNote)
);

// --- Documents ---
router.post(
  "/:id/documents",
  requirePermissions(["loan.write"]) as any,
  validateRequest({ body: addLoanDocumentSchema }),
  asyncWrapper(loanController.attachDocument)
);

router.get(
  "/:id/documents",
  requirePermissions(["loan.read"]) as any,
  asyncWrapper(loanController.listDocuments)
);

export default router;

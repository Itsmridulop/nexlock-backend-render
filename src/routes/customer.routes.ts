import { Router } from "express";
import { customerController } from "../modules/customer/customer.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import { createCustomerSchema, updateCustomerSchema } from "../modules/customer/customer.validator";

const router = Router();

router.use(authenticate as any);

router.post(
  "/",
  requirePermissions(["customer.write"]) as any,
  validateRequest({ body: createCustomerSchema }),
  asyncWrapper(customerController.create)
);

router.get(
  "/",
  requirePermissions(["customer.read"]) as any,
  asyncWrapper(customerController.list)
);

router.get(
  "/:id",
  requirePermissions(["customer.read"]) as any,
  asyncWrapper(customerController.getOne)
);

router.put(
  "/:id",
  requirePermissions(["customer.write"]) as any,
  validateRequest({ body: updateCustomerSchema }),
  asyncWrapper(customerController.update)
);

router.delete(
  "/:id",
  requirePermissions(["customer.write"]) as any,
  asyncWrapper(customerController.delete)
);

router.get(
  "/:id/timeline",
  requirePermissions(["customer.read"]) as any,
  asyncWrapper(customerController.getTimeline)
);

router.post(
  "/:id/notes",
  requirePermissions(["customer.write"]) as any,
  asyncWrapper(customerController.createNote)
);

router.get(
  "/:id/notes",
  requirePermissions(["customer.read"]) as any,
  asyncWrapper(customerController.listNotes)
);

router.delete(
  "/:id/notes/:noteId",
  requirePermissions(["customer.write"]) as any,
  asyncWrapper(customerController.deleteNote)
);

export default router;

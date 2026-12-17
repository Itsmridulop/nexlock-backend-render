import { Router } from "express";
import { RoleController } from "../modules/role/role.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requireAnyPermission } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  createRoleSchema,
  updateRoleSchema,
  queryRoleSchema,
} from "../modules/role/role.validator";

const router = Router();
const controller = new RoleController();

router.use(authenticate as any);

router.get(
  "/permissions",
  requireAnyPermission(["role.read", "role.manage"]),
  asyncWrapper(controller.listPermissions)
);

router.get(
  "/",
  requireAnyPermission(["role.read", "role.manage"]),
  validateRequest({ query: queryRoleSchema }),
  asyncWrapper(controller.list)
);

router.post(
  "/",
  requireAnyPermission(["role.create", "role.manage"]),
  validateRequest({ body: createRoleSchema }),
  asyncWrapper(controller.create)
);

router.get(
  "/:id",
  requireAnyPermission(["role.read", "role.manage"]),
  asyncWrapper(controller.getById)
);

router.put(
  "/:id",
  requireAnyPermission(["role.update", "role.manage"]),
  validateRequest({ body: updateRoleSchema }),
  asyncWrapper(controller.update)
);

router.post(
  "/:id/clone",
  requireAnyPermission(["role.create", "role.manage"]),
  asyncWrapper(controller.clone)
);

router.delete(
  "/:id",
  requireAnyPermission(["role.delete", "role.manage"]),
  asyncWrapper(controller.delete)
);

export default router;

import { Router } from "express";
import { UserController } from "../modules/user/user.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requireAnyPermission } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  createUserSchema,
  updateUserSchema,
  queryUserSchema,
  resetPasswordSchema,
} from "../modules/user/user.validator";

const router = Router();
const controller = new UserController();

router.use(authenticate as any);

router.get(
  "/",
  requireAnyPermission(["user.read", "user.manage"]),
  validateRequest({ query: queryUserSchema }),
  asyncWrapper(controller.list)
);

router.post(
  "/",
  requireAnyPermission(["user.create", "user.manage"]),
  validateRequest({ body: createUserSchema }),
  asyncWrapper(controller.create)
);

router.get(
  "/:id",
  requireAnyPermission(["user.read", "user.manage"]),
  asyncWrapper(controller.getById)
);

router.put(
  "/:id",
  requireAnyPermission(["user.update", "user.manage"]),
  validateRequest({ body: updateUserSchema }),
  asyncWrapper(controller.update)
);

router.delete(
  "/:id",
  requireAnyPermission(["user.delete", "user.manage"]),
  asyncWrapper(controller.delete)
);

router.post(
  "/:id/reset-password",
  requireAnyPermission(["user.update", "user.manage"]),
  validateRequest({ body: resetPasswordSchema }),
  asyncWrapper(controller.resetPassword)
);

router.post(
  "/:id/force-logout",
  requireAnyPermission(["user.update", "user.manage"]),
  asyncWrapper(controller.forceLogout)
);

export default router;

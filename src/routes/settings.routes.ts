import { Router } from "express";
import { SettingsController } from "../modules/settings/settings.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requireAnyPermission } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import { updateSettingsSchema } from "../modules/settings/settings.validator";

const router = Router();
const controller = new SettingsController();

router.use(authenticate as any);

router.get(
  "/",
  requireAnyPermission(["settings.read", "settings.write"]),
  asyncWrapper(controller.get)
);

router.put(
  "/",
  requireAnyPermission(["settings.write"]),
  validateRequest({ body: updateSettingsSchema }),
  asyncWrapper(controller.update)
);

export default router;

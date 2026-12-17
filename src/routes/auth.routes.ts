import { Router } from "express";
import { AuthController } from "../modules/auth/auth.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import {
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from "../modules/auth/auth.validator";

const router = Router();
const controller = new AuthController();

router.post(
  "/login",
  validateRequest({ body: loginSchema }),
  asyncWrapper(controller.login)
);

// Refresh token is read from HttpOnly cookie — no body validation required
router.post(
  "/refresh",
  asyncWrapper(controller.refresh)
);

router.post(
  "/logout",
  asyncWrapper(controller.logout)
);

router.post(
  "/forgot-password",
  validateRequest({ body: forgotPasswordSchema }),
  asyncWrapper(controller.forgotPassword)
);

router.post(
  "/reset-password",
  validateRequest({ body: resetPasswordSchema }),
  asyncWrapper(controller.resetPassword)
);

router.post(
  "/change-password",
  authenticate as any,
  validateRequest({ body: changePasswordSchema }),
  asyncWrapper(controller.changePassword)
);

router.get(
  "/profile",
  authenticate as any,
  asyncWrapper(controller.profile)
);

export default router;

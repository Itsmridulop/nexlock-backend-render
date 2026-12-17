import { Router } from "express";
import { ApiResponse } from "../utils/api-response";
import { privacyPolicy, termsAndConditions } from "../services/legal/legal-content";

/**
 * Public (unauthenticated) — the Agent app fetches these during enrollment, before it has a
 * device token (the handshake that issues one hasn't happened yet at this point in the flow).
 */
const router = Router();

router.get("/privacy-policy", (req, res) => {
  ApiResponse.success(res, "Privacy policy retrieved", privacyPolicy);
});

router.get("/terms", (req, res) => {
  ApiResponse.success(res, "Terms and conditions retrieved", termsAndConditions);
});

export default router;

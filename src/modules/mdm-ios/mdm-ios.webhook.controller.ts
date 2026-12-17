import { Request, Response } from "express";
import { ApiResponse } from "../../utils/api-response";
import { mdmIosWebhookService } from "./mdm-ios.webhook.service";

export class MdmIosWebhookController {
  public receive = async (req: Request, res: Response): Promise<void> => {
    // req.rawBody is captured by the verify hook on the global express.json() call (app.ts) —
    // HMAC must be computed over the exact raw bytes NanoMDM sent, not a re-serialized object.
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!rawBody) {
      // Should be unreachable in practice (express.json() always populates it for a JSON
      // content-type request), but fail closed rather than silently skip verification.
      throw new Error("Raw request body was not captured — cannot verify webhook signature.");
    }

    mdmIosWebhookService.verifySignature(rawBody, req.header("X-Hmac-Signature"));
    await mdmIosWebhookService.handleEvent(req.body);

    ApiResponse.success(res, "Webhook event processed", {}, 200);
  };
}

export const mdmIosWebhookController = new MdmIosWebhookController();

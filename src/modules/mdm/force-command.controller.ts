import { Request, Response } from "express";
import { forceCommandService } from "./force-command.service";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { ApiResponse } from "../../utils/api-response";

export class ForceCommandController {
  public queueForceCommand = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };

    const record = await forceCommandService.queueForceCommand(tenantId, actor, req.body);
    ApiResponse.success(res, "Emergency command sent", record, 201);
  };

  // Deliberately unauthenticated — see ForceCommandService.acknowledgeForceCommand's doc
  // comment. The device calling this has no valid JWT; that's the entire reason this route
  // exists outside the normal device-auth-protected command pipeline.
  public acknowledgeForceCommand = async (req: Request, res: Response): Promise<void> => {
    const { deviceId, ackToken, result, error } = req.body;
    const outcome = await forceCommandService.acknowledgeForceCommand(deviceId, ackToken, result, error);
    ApiResponse.success(res, "Force command acknowledgement recorded", outcome, 200);
  };
}

export const forceCommandController = new ForceCommandController();

import { Request, Response } from "express";
import { commandService } from "./command.service";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { AuthenticatedDeviceRequest } from "../../middlewares/device-auth.middleware";
import { ApiResponse } from "../../utils/api-response";

export class CommandController {
  public queueCommand = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const actor = { userId: req.user!.userId, email: req.user!.email };

    const command = await commandService.queueCommand(tenantId, userDealerId, actor, req.body);
    ApiResponse.success(res, "MDM Command queued successfully", command, 201);
  };

  public getPendingCommands = async (req: AuthenticatedDeviceRequest, res: Response): Promise<void> => {
    const deviceId = req.device!.deviceId;
    const commands = await commandService.getPendingCommands(deviceId);
    ApiResponse.success(res, "Pending MDM commands retrieved", commands, 200);
  };

  public acknowledgeCommand = async (req: AuthenticatedDeviceRequest, res: Response): Promise<void> => {
    const deviceId = req.device!.deviceId;
    const commandId = req.params.id;
    const updatedCommand = await commandService.acknowledgeCommand(deviceId, commandId, req.body);
    ApiResponse.success(res, "MDM Command execution acknowledged", updatedCommand, 200);
  };

  public getDeviceCommandHistory = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const deviceId = (req.query.deviceId as string) || req.params.deviceId;

    const history = await commandService.getDeviceCommandHistory(tenantId, userDealerId, deviceId);
    ApiResponse.success(res, "Device command history retrieved", history, 200);
  };
}

export const commandController = new CommandController();

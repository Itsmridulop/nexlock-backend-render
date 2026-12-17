import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { SettingsService } from "./settings.service";

export class SettingsController {
  private settingsService = new SettingsService();

  public get = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const result = await this.settingsService.get(tenantId);
    return res.json({ success: true, data: result });
  };

  public update = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.settingsService.update(tenantId, req.body, actor);
    return res.json({ success: true, data: result });
  };
}

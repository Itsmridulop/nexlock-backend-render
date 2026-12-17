import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { UserService } from "./user.service";

export class UserController {
  private userService = new UserService();

  public list = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const result = await this.userService.list(tenantId, req.query);
    return res.json({ success: true, data: result });
  };

  public getById = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const result = await this.userService.getById(tenantId, req.params.id);
    return res.json({ success: true, data: result });
  };

  public create = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.userService.create(tenantId, req.body, actor);
    (req as any).targetId = result.id; // set targetId for automated audit middleware
    return res.status(201).json({ success: true, data: result });
  };

  public update = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.userService.update(tenantId, req.params.id, req.body, actor);
    (req as any).targetId = result.id; // set targetId for automated audit middleware
    return res.json({ success: true, data: result });
  };

  public delete = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    await this.userService.delete(tenantId, req.params.id, actor);
    (req as any).targetId = req.params.id; // set targetId for automated audit middleware
    return res.json({ success: true, message: "User deleted successfully" });
  };

  public resetPassword = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    await this.userService.resetPassword(tenantId, req.params.id, req.body, actor);
    (req as any).targetId = req.params.id;
    return res.json({ success: true, message: "Password reset successfully" });
  };

  public forceLogout = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    await this.userService.forceLogout(tenantId, req.params.id, actor);
    (req as any).targetId = req.params.id;
    return res.json({ success: true, message: "User logged out of all active sessions" });
  };
}

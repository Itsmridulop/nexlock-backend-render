import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { RoleService } from "./role.service";

export class RoleController {
  private roleService = new RoleService();

  public listPermissions = async (req: AuthenticatedRequest, res: Response) => {
    const result = await this.roleService.listPermissions();
    return res.json({ success: true, data: result });
  };

  public list = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const result = await this.roleService.list(tenantId, req.query);
    return res.json({ success: true, data: result });
  };

  public getById = async (req: AuthenticatedRequest, res: Response) => {
    const result = await this.roleService.getById(req.params.id);
    return res.json({ success: true, data: result });
  };

  public create = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.roleService.create(tenantId, req.body, actor);
    (req as any).targetId = result.id;
    return res.status(201).json({ success: true, data: result });
  };

  public update = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.roleService.update(tenantId, req.params.id, req.body, actor);
    (req as any).targetId = result.id;
    return res.json({ success: true, data: result });
  };

  public clone = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const result = await this.roleService.clone(tenantId, req.params.id, actor);
    (req as any).targetId = result.id;
    return res.status(201).json({ success: true, data: result });
  };

  public delete = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = { userId: req.user!.userId, email: req.user!.email };
    await this.roleService.delete(tenantId, req.params.id, actor);
    (req as any).targetId = req.params.id;
    return res.json({ success: true, message: "Role deleted successfully" });
  };
}

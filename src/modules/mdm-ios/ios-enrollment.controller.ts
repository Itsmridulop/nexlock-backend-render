import { Response } from "express";
import { Request } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { ApiResponse } from "../../utils/api-response";
import { iosEnrollmentService } from "./ios-enrollment.service";

export class IosEnrollmentController {
  public createSession = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const actor = { userId: req.user!.userId, email: req.user!.email };

    const session = await iosEnrollmentService.createEnrollmentSession(tenantId, userDealerId, actor, req.body);
    ApiResponse.success(res, "iOS enrollment profile generated", session, 201);
  };

  // Public — a fresh device's Safari/Setup Wizard has no auth context, same reasoning as
  // mdmController.downloadAgentApk. Content-Type matters here: application/x-apple-aspen-config
  // is what makes iOS offer to install the profile directly instead of just downloading a file.
  public downloadMobileConfig = async (req: Request, res: Response): Promise<void> => {
    const xml = await iosEnrollmentService.getMobileConfigXml(req.params.id);
    res.setHeader("Content-Type", "application/x-apple-aspen-config");
    res.setHeader("Content-Disposition", 'attachment; filename="nexlock-mdm.mobileconfig"');
    res.send(xml);
  };

  // Public — DEP/Setup Assistant fetches this generically, no session id, no auth context.
  public downloadDepMobileConfig = async (_req: Request, res: Response): Promise<void> => {
    const xml = await iosEnrollmentService.getDepMobileConfigXml();
    res.setHeader("Content-Type", "application/x-apple-aspen-config");
    res.setHeader("Content-Disposition", 'attachment; filename="nexlock-mdm.mobileconfig"');
    res.send(xml);
  };

  public assignDep = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const actor = { userId: req.user!.userId, email: req.user!.email };

    const result = await iosEnrollmentService.assignDeviceToDepProfile(tenantId, userDealerId, req.params.id, actor);
    ApiResponse.success(res, "Device assigned to DEP profile", result, 200);
  };

  public resyncRestrictions = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const actor = { userId: req.user!.userId, email: req.user!.email };

    const command = await iosEnrollmentService.resyncRestrictions(tenantId, userDealerId, req.params.id, actor);
    ApiResponse.success(res, "Restrictions profile re-sent to device", command, 200);
  };

  // One-time, tenant-wide catch-up — meant to be triggered manually right after Custom App/VPP
  // approval, to push the app to every device that enrolled during the gap before VPP existed.
  public backfillAppInstall = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tenantId = req.user!.tenantId;
    const result = await iosEnrollmentService.backfillAppInstall(tenantId);
    ApiResponse.success(res, "Backfill install attempted for all enrolled iOS devices", result, 200);
  };

  // Read-only org-wide config status — lets the admin Settings page show which iOS MDM pieces
  // are wired up (sidecars reachable-by-config, DEP profile defined, VPP auto-install ready)
  // without exposing any of the actual secret values. Presence-only (is the env var set), not a
  // live connectivity check against NanoMDM/scep/NanoDEP/Apple's VPP API.
  public getStatus = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const status = iosEnrollmentService.getMdmStatus();
    ApiResponse.success(res, "iOS MDM configuration status", status, 200);
  };
}

export const iosEnrollmentController = new IosEnrollmentController();

import { Request, Response } from "express";
import { DealerStaffService } from "./dealer-staff.service";
import { ApiResponse } from "../../utils/api-response";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { ForbiddenException } from "../../utils/api-errors";

// Same cross-origin cookie settings as AuthController's admin equivalent — the dealer app
// (mobile/RN) and this API are always cross-origin, so SameSite=None + Secure is required
// for the cookie to be sent back at all.
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

export class DealerStaffController {
  private staffService = new DealerStaffService();

  login = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.get("user-agent");
    const result = await this.staffService.login(req.body, ipAddress, userAgent);

    res.cookie("dealerRefreshToken", result.refreshToken, {
      ...COOKIE_OPTIONS,
      maxAge: result.refreshMaxAge,
    });

    // Also returned in the response body (not just the cookie) — the RN app's own secure
    // storage is the primary token store on mobile, unlike the admin web panel which relies
    // on the browser's cookie jar exclusively.
    const { refreshMaxAge, ...responseData } = result;
    return ApiResponse.success(res, "Dealer staff authenticated successfully", responseData);
  };

  refresh = async (req: Request, res: Response) => {
    const ipAddress = req.ip || req.socket.remoteAddress;
    const userAgent = req.get("user-agent");

    const token = req.cookies?.dealerRefreshToken || req.body?.refreshToken;
    if (!token) {
      return ApiResponse.failure(res, "Refresh token not found", [], 401);
    }

    const result = await this.staffService.refresh(token, ipAddress, userAgent);

    res.cookie("dealerRefreshToken", result.refreshToken, {
      ...COOKIE_OPTIONS,
      maxAge: result.refreshMaxAge,
    });

    return ApiResponse.success(res, "Token refreshed successfully", {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });
  };

  logout = async (req: Request, res: Response) => {
    const token = req.cookies?.dealerRefreshToken || req.body?.refreshToken;
    if (token) {
      await this.staffService.logout(token);
    }
    res.clearCookie("dealerRefreshToken", { ...COOKIE_OPTIONS });
    return ApiResponse.success(res, "Logout successful");
  };

  // Self-service, not dealer-boundary-gated — any authenticated staff member registers their
  // own token for their own account, same way the Agent app's Device.fcmToken gets set.
  updateMyFcmToken = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const { userId, tenantId } = authReq.user!;
    const { fcmToken } = req.body;
    if (typeof fcmToken !== "string" || !fcmToken) {
      return ApiResponse.success(res, "No token provided, nothing to update");
    }
    await this.staffService.updateFcmToken(userId, tenantId, fcmToken);
    return ApiResponse.success(res, "Push token registered");
  };

  private enforceDealerBoundary(req: Request) {
    const authReq = req as AuthenticatedRequest;
    const { role, dealerId: operatorDealerId } = authReq.user!;
    const routeDealerId = req.params.dealerId;

    // Super Admin gets wildcard bypass. Dealer Admin is bound to their dealerId.
    if (role !== "Super Admin" && operatorDealerId !== routeDealerId) {
      throw new ForbiddenException("Access denied: You are only authorized to manage staff members within your own dealer network.");
    }
  }

  create = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId } = req.params;
    const isSuperAdmin = authReq.user!.role === "Super Admin";

    const result = await this.staffService.createStaff(dealerId, tenantId, operatorId, req.body, isSuperAdmin);
    
    // Inject target ID for audit log middleware
    (req as any).targetId = result.id;

    const { passwordHash, ...safeResult } = result;
    return ApiResponse.success(res, "Dealer staff created successfully", safeResult, 201, {});
  };

  update = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId, id } = req.params;

    const result = await this.staffService.updateStaff(id, dealerId, tenantId, operatorId, req.body);
    (req as any).targetId = result.id;

    const { passwordHash, ...safeResult } = result;
    return ApiResponse.success(res, "Dealer staff updated successfully", safeResult, 200, {});
  };

  getById = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const { dealerId, id } = req.params;

    const result = await this.staffService.getStaffById(id, dealerId, tenantId);
    return ApiResponse.success(res, "Dealer staff retrieved successfully", result, 200, {});
  };

  list = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const { dealerId } = req.params;

    const result = await this.staffService.listStaff(dealerId, tenantId, req.query);
    return ApiResponse.success(res, "Dealer staff list retrieved successfully", result.staff, 200, result.pagination);
  };

  deactivate = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId, id } = req.params;

    const result = await this.staffService.deactivateStaff(id, dealerId, tenantId, operatorId);
    (req as any).targetId = result.id;

    const { passwordHash, ...safeResult } = result;
    return ApiResponse.success(res, "Dealer staff deactivated successfully", safeResult, 200, {});
  };

  activate = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId, id } = req.params;

    const result = await this.staffService.activateStaff(id, dealerId, tenantId, operatorId);
    (req as any).targetId = result.id;

    const { passwordHash, ...safeResult } = result;
    return ApiResponse.success(res, "Dealer staff activated successfully", safeResult, 200, {});
  };

  resetPassword = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId, id } = req.params;

    await this.staffService.resetPassword(id, dealerId, tenantId, operatorId, req.body);
    (req as any).targetId = id;

    return ApiResponse.success(res, "Dealer staff password reset successfully", {}, 200, {});
  };

  delete = async (req: Request, res: Response) => {
    this.enforceDealerBoundary(req);
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { dealerId, id } = req.params;

    await this.staffService.softDeleteStaff(id, dealerId, tenantId, operatorId);
    (req as any).targetId = id;

    return ApiResponse.success(res, "Dealer staff deleted successfully", { id }, 200, {});
  };
}

import { Request, Response } from "express";
import { DealerService } from "./dealer.service";
import { ApiResponse } from "../../utils/api-response";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";

export class DealerController {
  private dealerService = new DealerService();

  create = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;

    const result = await this.dealerService.createDealer(tenantId, operatorId, req.body);
    
    // Pass created target ID to the audit logging context
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer created successfully", result, 201, {});
  };

  update = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;

    const result = await this.dealerService.updateDealer(id, tenantId, operatorId, req.body);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer updated successfully", result, 200, {});
  };

  getById = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const { id } = req.params;

    const result = await this.dealerService.getDealerById(id, tenantId);
    return ApiResponse.success(res, "Dealer retrieved successfully", result, 200, {});
  };

  list = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;

    const result = await this.dealerService.listDealers(tenantId, req.query);
    return ApiResponse.success(res, "Dealers list retrieved successfully", result.dealers, 200, result.pagination);
  };

  suspend = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;

    const result = await this.dealerService.suspendDealer(id, tenantId, operatorId);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer suspended successfully", result, 200, {});
  };

  activate = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;

    const result = await this.dealerService.activateDealer(id, tenantId, operatorId);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer activated successfully", result, 200, {});
  };

  setDistributorStatus = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { isDistributor } = req.body;

    const result = await this.dealerService.setDistributorStatus(id, tenantId, operatorId, isDistributor);
    (req as any).targetId = result.id;

    return ApiResponse.success(
      res,
      isDistributor ? "Dealer converted to distributor" : "Distributor status revoked",
      result,
      200,
      {}
    );
  };

  setDealerDistributorLink = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { distributorId } = req.body;

    const result = await this.dealerService.setDealerDistributorLink(id, tenantId, operatorId, distributorId);
    (req as any).targetId = result.id;

    return ApiResponse.success(
      res,
      distributorId ? "Dealer linked to distributor" : "Dealer unlinked from distributor",
      result,
      200,
      {}
    );
  };

  setDistributorQuotaExclusion = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { excludeFromDistributorQuota } = req.body;

    const result = await this.dealerService.setDistributorQuotaExclusion(id, tenantId, operatorId, excludeFromDistributorQuota);
    (req as any).targetId = result.id;

    return ApiResponse.success(
      res,
      excludeFromDistributorQuota
        ? "Dealer's pre-existing quota/usage hidden from its distributor's pool"
        : "Dealer's quota/usage now counts against its distributor's pool",
      result,
      200,
      {}
    );
  };

  setCountPendingAssignedAsQuotaUsed = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { countPendingAssignedAsQuotaUsed } = req.body;

    const result = await this.dealerService.setCountPendingAssignedAsQuotaUsed(id, tenantId, operatorId, countPendingAssignedAsQuotaUsed);
    (req as any).targetId = result.id;

    return ApiResponse.success(
      res,
      countPendingAssignedAsQuotaUsed
        ? "Devices already promised to a customer now count against this dealer's quota"
        : "Only fully-enrolled devices count against this dealer's quota again",
      result,
      200,
      {}
    );
  };

  setTestAccountStatus = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { isTestAccount } = req.body;

    const result = await this.dealerService.setTestAccountStatus(id, tenantId, operatorId, isTestAccount);
    (req as any).targetId = result.id;

    return ApiResponse.success(
      res,
      isTestAccount ? "Dealer marked as a test account" : "Test-account flag removed",
      result,
      200,
      {}
    );
  };

  setFeatures = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;
    const { enabledFeatures } = req.body;

    const result = await this.dealerService.setDealerFeatures(id, tenantId, operatorId, enabledFeatures);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer features updated", result, 200, {});
  };

  delete = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;

    const result = await this.dealerService.softDeleteDealer(id, tenantId, operatorId);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer soft-deleted successfully", { id: result.id }, 200, {});
  };

  restore = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const tenantId = authReq.user!.tenantId;
    const operatorId = authReq.user!.userId;
    const { id } = req.params;

    const result = await this.dealerService.restoreDealer(id, tenantId, operatorId);
    (req as any).targetId = result.id;

    return ApiResponse.success(res, "Dealer restored successfully", result, 200, {});
  };
}

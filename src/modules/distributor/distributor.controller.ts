import { Request, Response } from "express";
import { DistributorService } from "./distributor.service";
import { ApiResponse } from "../../utils/api-response";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { BadRequestException } from "../../utils/api-errors";

export class DistributorController {
  private distributorService = new DistributorService();

  getSummary = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const result = await this.distributorService.getSummary(authReq.user!.tenantId, authReq.user!.dealerId!);
    return ApiResponse.success(res, "Distributor summary fetched", result, 200, {});
  };

  listConnectors = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const result = await this.distributorService.listConnectors(authReq.user!.tenantId, authReq.user!.dealerId!);
    return ApiResponse.success(res, "Connector dealers fetched", result, 200, {});
  };

  createConnector = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const result = await this.distributorService.createConnector(
      authReq.user!.tenantId,
      authReq.user!.dealerId!,
      authReq.user!.userId,
      req.body
    );
    (req as any).targetId = result.id;
    return ApiResponse.success(res, "Connector dealer created", result, 201, {});
  };

  adjustConnectorQuota = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const result = await this.distributorService.adjustConnectorQuota(
      authReq.user!.tenantId,
      authReq.user!.dealerId!,
      req.params.id,
      req.body
    );
    return ApiResponse.success(res, "Connector quota updated", result, 200, {});
  };

  getAnalytics = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const result = await this.distributorService.getAnalytics(authReq.user!.tenantId, authReq.user!.dealerId!);
    return ApiResponse.success(res, "Distributor analytics fetched", result, 200, {});
  };

  getBilling = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const { from, to } = req.query as { from?: string; to?: string };
    if (!from || !to) {
      throw new BadRequestException("from and to query params are required.");
    }
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      throw new BadRequestException("from and to must be valid dates.");
    }
    if (fromDate > toDate) {
      throw new BadRequestException("from must be before to.");
    }
    const result = await this.distributorService.getBilling(authReq.user!.tenantId, authReq.user!.dealerId!, fromDate, toDate);
    return ApiResponse.success(res, "Distributor billing fetched", result, 200, {});
  };

  backfillLinkedAt = async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.user!.role !== "Super Admin") {
      throw new BadRequestException("Only Super Admin can run this backfill.");
    }
    const result = await this.distributorService.backfillDistributorLinkedAt(authReq.user!.tenantId);
    return ApiResponse.success(res, "distributorLinkedAt backfilled", result, 200, {});
  };
}

import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { financeService } from "./finance.service";
import { receivePaymentSchema } from "./finance.validator";
import { BadRequestException } from "../../utils/api-errors";
import { ApiResponse } from "../../utils/api-response";

export class FinanceController {
  getSummary = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const loanId = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const summary = await financeService.getLoanSummary(loanId, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan financing summary retrieved successfully", summary);
  };

  receivePayment = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = receivePaymentSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const result = await financeService.receiveManualPayment(tenantId, validation.data, actor);
    return ApiResponse.success(res, "Payment recorded successfully", result, 201);
  };

  getAuditSummary = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;
    const summary = await financeService.getAuditSummary(tenantId, dealerId);
    return ApiResponse.success(res, "Payment audit summary retrieved successfully", summary);
  };

  getPaymentAuditTrails = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const trails = await financeService.getPaymentAuditTrails(tenantId);
    return ApiResponse.success(res, "Payment audit trails retrieved successfully", trails);
  };

  updatePayment = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { id } = req.params;
    const { amountReceived, remarks } = req.body;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
    };
    const trace = {
      requestId: req.id,
      correlationId: req.correlationId,
    };

    const result = await financeService.updateManualPayment(tenantId, id, { amountReceived, remarks }, actor, trace);
    return ApiResponse.success(res, "Payment updated successfully", result);
  };

  deletePayment = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { id } = req.params;
    const { reason } = req.body;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
    };
    const trace = {
      requestId: req.id,
      correlationId: req.correlationId,
    };

    const result = await financeService.deleteManualPayment(tenantId, id, actor, trace, reason);
    return ApiResponse.success(res, "Payment deleted successfully", result);
  };
}

export const financeController = new FinanceController();

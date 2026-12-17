import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { emiService } from "./emi.service";
import { createEmiScheduleSchema, updateEmiSchema, waiveEmiSchema, addEmiNoteSchema } from "./emi.validator";
import { BadRequestException } from "../../utils/api-errors";
import { ApiResponse } from "../../utils/api-response";

export class EmiController {
  generateSchedule = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = createEmiScheduleSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const emis = await emiService.generateEmiSchedule(
      validation.data.loanId,
      tenantId,
      { userId: req.user!.userId, email: req.user!.email }
    );

    return ApiResponse.success(res, "EMI schedule generated successfully", emis, 201);
  };

  getLoanSchedule = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const loanId = req.params.loanId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const schedule = await emiService.getLoanSchedule(loanId, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan EMI schedule retrieved successfully", schedule);
  };

  getEmiDetails = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const emi = await emiService.getEmiDetails(id, tenantId, userDealerId);
    return ApiResponse.success(res, "EMI details retrieved successfully", emi);
  };

  updateEmi = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;

    const validation = updateEmiSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const emi = await emiService.updateEmi(
      id,
      tenantId,
      validation.data,
      { userId: req.user!.userId, email: req.user!.email }
    );

    return ApiResponse.success(res, "EMI updated successfully", emi);
  };

  waiveEmi = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;

    const validation = waiveEmiSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const emi = await emiService.waiveEmi(
      id,
      tenantId,
      validation.data.remarks,
      { userId: req.user!.userId, email: req.user!.email }
    );

    return ApiResponse.success(res, "EMI waived successfully", emi);
  };

  cancelEmi = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;

    const validation = waiveEmiSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const emi = await emiService.cancelEmi(
      id,
      tenantId,
      validation.data.remarks,
      { userId: req.user!.userId, email: req.user!.email }
    );

    return ApiResponse.success(res, "EMI cancelled successfully", emi);
  };

  listEmis = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const result = await emiService.listEmis(tenantId, req.query, userDealerId);
    return ApiResponse.success(res, "EMI list retrieved successfully", result.emis, 200, {
      pagination: result.pagination,
    });
  };

  getCollectionSummary = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const summary = await emiService.getCollectionSummary(tenantId, userDealerId);
    return ApiResponse.success(res, "Collection summary retrieved successfully", summary);
  };

  // --- EMI Notes ---
  addEmiNote = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;

    const validation = addEmiNoteSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const note = await emiService.addEmiNote(
      id,
      tenantId,
      validation.data.note,
      validation.data.category || "GENERAL",
      { userId: req.user!.userId, email: req.user!.email }
    );

    return ApiResponse.success(res, "EMI note added successfully", note, 201);
  };

  getEmiNotes = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const notes = await emiService.getEmiNotes(id, tenantId, userDealerId);
    return ApiResponse.success(res, "EMI notes retrieved successfully", notes);
  };

  deleteEmiNote = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const noteId = req.params.noteId;

    await emiService.deleteEmiNote(id, noteId, tenantId, { userId: req.user!.userId, email: req.user!.email });
    return ApiResponse.success(res, "EMI note deleted successfully");
  };

  getEmiTimeline = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const timeline = await emiService.getEmiTimeline(id, tenantId, userDealerId);
    return ApiResponse.success(res, "EMI timeline retrieved successfully", timeline);
  };
}

export const emiController = new EmiController();

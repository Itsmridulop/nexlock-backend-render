import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { loanService } from "./loan.service";
import { ApiResponse } from "../../utils/api-response";
import { BadRequestException } from "../../utils/api-errors";

export class LoanController {
  create = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const loan = await loanService.createLoan(tenantId, req.body, actor);
    return ApiResponse.success(res, "Loan application created successfully", loan, 201);
  };

  list = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const result = await loanService.listLoans(tenantId, req.query, userDealerId);
    return ApiResponse.success(res, "Loans retrieved successfully", result.loans, 200, {
      pagination: result.pagination,
    });
  };

  getOne = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const loan = await loanService.getLoan(id, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan retrieved successfully", loan);
  };

  update = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const loan = await loanService.updateLoan(id, tenantId, req.body, actor);
    return ApiResponse.success(res, "Loan details updated successfully", loan);
  };

  delete = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    await loanService.deleteLoan(id, tenantId, actor);
    return ApiResponse.success(res, "Loan deleted successfully");
  };

  changeStatus = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const { status, remarks } = req.body;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const loan = await loanService.changeLoanStatus(id, tenantId, status, remarks, actor);
    return ApiResponse.success(res, "Loan status changed successfully", loan);
  };

  getTimeline = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const timeline = await loanService.getLoanTimeline(id, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan timeline retrieved successfully", timeline);
  };

  // --- Notes ---
  createNote = async (req: AuthenticatedRequest, res: Response) => {
    const loanId = req.params.id;
    const tenantId = req.user!.tenantId;
    const { note, category } = req.body;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const result = await loanService.addLoanNote(loanId, tenantId, note, category, actor);
    return ApiResponse.success(res, "Loan note created successfully", result, 201);
  };

  listNotes = async (req: AuthenticatedRequest, res: Response) => {
    const loanId = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const notes = await loanService.getLoanNotes(loanId, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan notes retrieved successfully", notes);
  };

  deleteNote = async (req: AuthenticatedRequest, res: Response) => {
    const loanId = req.params.id;
    const noteId = req.params.noteId;
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    await loanService.deleteLoanNote(loanId, noteId, tenantId, actor);
    return ApiResponse.success(res, "Loan note deleted successfully");
  };

  // --- Documents ---
  attachDocument = async (req: AuthenticatedRequest, res: Response) => {
    const loanId = req.params.id;
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const doc = await loanService.attachLoanDocument(loanId, tenantId, req.body, actor);
    return ApiResponse.success(res, "Loan document uploaded successfully", doc, 201);
  };

  listDocuments = async (req: AuthenticatedRequest, res: Response) => {
    const loanId = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const docs = await loanService.getLoanDocuments(loanId, tenantId, userDealerId);
    return ApiResponse.success(res, "Loan documents retrieved successfully", docs);
  };
}

export const loanController = new LoanController();

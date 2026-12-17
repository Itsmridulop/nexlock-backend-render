import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { customerService } from "./customer.service";
import { ApiResponse } from "../../utils/api-response";
import { BadRequestException } from "../../utils/api-errors";

export class CustomerController {
  create = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };

    const customer = await customerService.createCustomer(tenantId, req.body, actor);
    return ApiResponse.success(res, "Customer registered successfully", customer, 201);
  };

  list = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const result = await customerService.listCustomers(tenantId, req.query, userDealerId);
    return ApiResponse.success(res, "Customers retrieved successfully", result.customers, 200, {
      pagination: result.pagination,
    });
  };

  getOne = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const customer = await customerService.getCustomer(id, tenantId, userDealerId);
    return ApiResponse.success(res, "Customer retrieved successfully", customer);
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

    const customer = await customerService.updateCustomer(id, tenantId, req.body, actor);
    return ApiResponse.success(res, "Customer updated successfully", customer);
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

    await customerService.deleteCustomer(id, tenantId, actor);
    return ApiResponse.success(res, "Customer deleted successfully");
  };

  getTimeline = async (req: AuthenticatedRequest, res: Response) => {
    const id = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;

    const timeline = await customerService.getCustomerTimeline(id, tenantId, userDealerId);
    return ApiResponse.success(res, "Customer timeline retrieved successfully", timeline);
  };

  // --- Customer Notes handlers ---
  createNote = async (req: AuthenticatedRequest, res: Response) => {
    const customerId = req.params.id;
    const tenantId = req.user!.tenantId;
    const noteText = req.body.note;
    if (!noteText || typeof noteText !== "string" || !noteText.trim()) {
      throw new BadRequestException("Note content is required.");
    }
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };
    const note = await customerService.addCustomerNote(customerId, tenantId, noteText, actor);
    return ApiResponse.success(res, "Customer note created successfully", note, 201);
  };

  listNotes = async (req: AuthenticatedRequest, res: Response) => {
    const customerId = req.params.id;
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.dealerId;
    const notes = await customerService.getCustomerNotes(customerId, tenantId, userDealerId);
    return ApiResponse.success(res, "Customer notes retrieved successfully", notes);
  };

  deleteNote = async (req: AuthenticatedRequest, res: Response) => {
    const customerId = req.params.id;
    const noteId = req.params.noteId;
    const tenantId = req.user!.tenantId;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
      role: req.user!.role,
      dealerId: req.user!.dealerId,
    };
    await customerService.deleteCustomerNote(customerId, noteId, tenantId, actor);
    return ApiResponse.success(res, "Customer note deleted successfully");
  };
}
export const customerController = new CustomerController();

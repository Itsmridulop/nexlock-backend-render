import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { deviceService } from "./device.service";
import {
  stockDevicesSchema,
  updateDeviceSchema,
  statusTransitionSchema,
  addDeviceNoteSchema,
  enrollDeviceSchema,
} from "./device.validator";
import { BadRequestException } from "../../utils/api-errors";
import { ApiResponse } from "../../utils/api-response";

export class DeviceController {
  enrollDevice = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;
    const validation = enrollDeviceSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const session = await deviceService.enrollDevice(tenantId, userDealerId, validation.data, actor);
    return ApiResponse.success(res, "Device enrollment session initialized successfully", session, 201);
  };
  // ==========================================
  // INVENTORY STOCKING
  // ==========================================
  stockDevices = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = stockDevicesSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const devices = await deviceService.stockDevices(tenantId, validation.data, actor);
    return ApiResponse.success(res, `${devices.length} hardware devices registered successfully`, devices, 201);
  };

  // ==========================================
  // DEVICES
  // ==========================================
  getOne = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const device = await deviceService.getDevice(id, tenantId, userDealerId);
    return ApiResponse.success(res, "Device profile retrieved successfully", device);
  };

  sendPaymentReminder = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const result = await deviceService.sendPaymentReminder(tenantId, userDealerId, id, actor);
    return ApiResponse.success(res, "Payment reminder sent successfully", result);
  };

  getMyUsage = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    // Dealer/dealer-staff users get their own dealerId from the token. Super Admin has no
    // dealerId of their own — for the admin panel's per-dealer view, they must pass one
    // explicitly via ?dealerId=.
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : (req.query.dealerId as string | undefined);

    if (!dealerId) {
      throw new BadRequestException("dealerId is required (Super Admin must pass it as a query parameter).");
    }

    const usage = await deviceService.getDealerUsage(tenantId, dealerId);
    return ApiResponse.success(res, "Device enrollment usage retrieved successfully", usage);
  };

  update = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const validation = updateDeviceSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    // customerId/loanId are incident-correction-only (see updateDeviceSchema) — strip them out
    // for anyone but Super Admin rather than rejecting the whole request, so an ordinary
    // dealer-staff update that happens to include other valid fields still succeeds.
    const isSuperAdmin = req.user!.role === "Super Admin";
    if (!isSuperAdmin) {
      delete (validation.data as any).customerId;
      delete (validation.data as any).loanId;
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const device = await deviceService.updateDevice(id, tenantId, validation.data, userDealerId, actor, isSuperAdmin);
    return ApiResponse.success(res, "Device updated successfully", device);
  };

  list = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const result = await deviceService.listDevices(tenantId, req.query, userDealerId);
    return ApiResponse.success(res, "Device inventory list retrieved successfully", result.devices, 200, {
      pagination: result.pagination,
    });
  };

  changeStatus = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const validation = statusTransitionSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const updated = await deviceService.changeStatus(
      id,
      tenantId,
      validation.data.newStatus,
      validation.data.reason,
      validation.data.remarks,
      userDealerId,
      actor
    );

    return ApiResponse.success(res, "Device status transitioned successfully", updated);
  };

  archive = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const archived = await deviceService.archiveDevice(id, tenantId, userDealerId, actor);
    return ApiResponse.success(res, "Device archived successfully", archived);
  };

  unarchive = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const userDealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId : undefined;

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const restored = await deviceService.unarchiveDevice(id, tenantId, userDealerId, actor);
    return ApiResponse.success(res, "Device restored from archive", restored);
  };

  delete = async (req: AuthenticatedRequest, res: Response) => {
    return this.archive(req, res);
  };

  addNote = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;

    const validation = addDeviceNoteSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const note = await deviceService.addDeviceNote(
      id,
      tenantId,
      validation.data.note,
      validation.data.category || "GENERAL",
      actor
    );
    return ApiResponse.success(res, "Device note added successfully", note, 201);
  };

  deleteNote = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const noteId = req.params.noteId;

    await deviceService.deleteDeviceNote(id, noteId, tenantId);
    return ApiResponse.success(res, "Device note deleted successfully");
  };

  triggerCommand = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const id = req.params.id;
    const { commandType, payload } = req.body;

    if (!commandType) {
      throw new BadRequestException("Command type is required.");
    }

    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };

    const cmd = await deviceService.triggerCommand(id, tenantId, commandType, payload, actor);
    return ApiResponse.success(res, "Remote command queued successfully", cmd, 201);
  };

  getReleaseStatus = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const data = await deviceService.getReleaseStatus(tenantId);
    return ApiResponse.success(res, "Release command status retrieved successfully", data);
  };

  retryReleaseCommand = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { id } = req.params;
    const actor = {
      userId: req.user!.userId,
      email: req.user!.email,
    };
    const data = await deviceService.retryReleaseCommand(tenantId, id, actor);
    return ApiResponse.success(res, "Release command retry triggered successfully", data);
  };

  getReleaseHistory = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const data = await deviceService.getReleaseHistory(tenantId);
    return ApiResponse.success(res, "Release command history retrieved successfully", data);
  };

  getReleaseTimeline = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { deviceId } = req.params;
    const data = await deviceService.getReleaseTimeline(tenantId, deviceId);
    return ApiResponse.success(res, "Release command timeline retrieved successfully", data);
  };

  getReleaseDetails = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { id } = req.params;
    const data = await deviceService.getReleaseDetails(tenantId, id);
    return ApiResponse.success(res, "Release command details retrieved successfully", data);
  };
}

export const deviceController = new DeviceController();

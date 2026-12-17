import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { mdmCatalogService } from "./mdm.catalog.service";
import {
  createBrandSchema,
  updateBrandSchema,
  createModelSchema,
  updateModelSchema,
  createVariantSchema,
  updateVariantSchema,
} from "./mdm.catalog.validator";
import { BadRequestException } from "../../utils/api-errors";
import { ApiResponse } from "../../utils/api-response";

export class MdmCatalogController {
  // ==========================================
  // BRANDS
  // ==========================================
  listBrands = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const brands = await mdmCatalogService.listBrands(tenantId, req.query);
    return ApiResponse.success(res, "Brand catalog retrieved successfully", brands);
  };

  createBrand = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = createBrandSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const brand = await mdmCatalogService.createBrand(tenantId, validation.data, actor);
    return ApiResponse.success(res, "Brand registered successfully", brand, 201);
  };

  updateBrand = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = updateBrandSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const brand = await mdmCatalogService.updateBrand(tenantId, req.params.id, validation.data);
    return ApiResponse.success(res, "Brand updated successfully", brand);
  };

  archiveBrand = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const brand = await mdmCatalogService.archiveBrand(tenantId, req.params.id);
    return ApiResponse.success(res, "Brand archived successfully", brand);
  };

  // ==========================================
  // MODELS
  // ==========================================
  listModels = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const models = await mdmCatalogService.listModels(tenantId, req.query);
    return ApiResponse.success(res, "Device model catalog retrieved successfully", models);
  };

  createModel = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = createModelSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const actor = { userId: req.user!.userId, email: req.user!.email };
    const model = await mdmCatalogService.createModel(tenantId, validation.data, actor);
    return ApiResponse.success(res, "Device model registered successfully", model, 201);
  };

  updateModel = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = updateModelSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const model = await mdmCatalogService.updateModel(tenantId, req.params.id, validation.data);
    return ApiResponse.success(res, "Device model updated successfully", model);
  };

  archiveModel = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const model = await mdmCatalogService.archiveModel(tenantId, req.params.id);
    return ApiResponse.success(res, "Device model archived successfully", model);
  };

  // ==========================================
  // VARIANTS
  // ==========================================
  listVariants = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const variants = await mdmCatalogService.listVariants(tenantId, req.query);
    return ApiResponse.success(res, "Variant spec catalog retrieved successfully", variants);
  };

  createVariant = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = createVariantSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const variant = await mdmCatalogService.createVariant(tenantId, validation.data);
    return ApiResponse.success(res, "Variant registered in catalog successfully", variant, 201);
  };

  updateVariant = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const validation = updateVariantSchema.safeParse(req.body);
    if (!validation.success) {
      throw new BadRequestException("Validation failed", validation.error.errors);
    }
    const variant = await mdmCatalogService.updateVariant(tenantId, req.params.id, validation.data);
    return ApiResponse.success(res, "Variant specifications updated successfully", variant);
  };

  archiveVariant = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const variant = await mdmCatalogService.archiveVariant(tenantId, req.params.id);
    return ApiResponse.success(res, "Variant archived successfully", variant);
  };
}

export const mdmCatalogController = new MdmCatalogController();

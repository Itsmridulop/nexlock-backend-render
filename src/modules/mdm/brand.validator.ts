import { z } from "zod";

export const createBrandSchema = z.object({
  name: z.string().trim().min(1, "Brand name is required"),
  manufacturer: z.string().trim().min(1, "Manufacturer name is required"),
  country: z.string().trim().default("India").optional(),
  status: z.enum(["active", "inactive"]).default("active").optional(),
  remarks: z.string().trim().optional().nullable(),
});

export const updateBrandSchema = z.object({
  name: z.string().trim().min(1).optional(),
  manufacturer: z.string().trim().min(1).optional(),
  country: z.string().trim().optional(),
  status: z.enum(["active", "inactive"]).optional(),
  remarks: z.string().trim().optional().nullable(),
  isArchived: z.boolean().optional(),
});

export const createModelSchema = z.object({
  brandId: z.string().uuid("Invalid Brand ID format"),
  modelName: z.string().trim().min(1, "Model name is required"),
  launchYear: z.number().int().min(2000).max(2100).default(new Date().getFullYear()),
  category: z.enum(["Android Phone", "Tablet", "Rugged Device"]).default("Android Phone"),
  description: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active").optional(),
});

export const updateModelSchema = z.object({
  brandId: z.string().uuid("Invalid Brand ID format").optional(),
  modelName: z.string().trim().min(1).optional(),
  launchYear: z.number().int().min(2000).max(2100).optional(),
  category: z.enum(["Android Phone", "Tablet", "Rugged Device"]).optional(),
  description: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).optional(),
  isArchived: z.boolean().optional(),
});

export const createVariantSchema = z.object({
  modelId: z.string().uuid("Invalid Model ID format"),
  ram: z.string().trim().min(1, "RAM is required"),
  storage: z.string().trim().min(1, "Storage is required"),
  color: z.string().trim().min(1, "Color is required"),
  sku: z.string().trim().optional().nullable(),
  warrantyMonths: z.number().int().positive().default(12),
  gstPercent: z.number().nonnegative().default(18.00),
  dimensions: z.string().trim().optional().nullable(),
  weight: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active").optional(),
});

export const updateVariantSchema = z.object({
  modelId: z.string().uuid("Invalid Model ID").optional(),
  ram: z.string().trim().min(1).optional(),
  storage: z.string().trim().min(1).optional(),
  color: z.string().trim().min(1).optional(),
  sku: z.string().trim().optional().nullable(),
  warrantyMonths: z.number().int().positive().optional(),
  gstPercent: z.number().nonnegative().optional(),
  dimensions: z.string().trim().optional().nullable(),
  weight: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).optional(),
  isArchived: z.boolean().optional(),
});

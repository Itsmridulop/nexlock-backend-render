import { z } from "zod";

export const createBrandSchema = z.object({
  name: z.string().trim().min(1, "Brand name is required"),
  manufacturer: z.string().trim().min(1, "Manufacturer is required"),
  country: z.string().trim().min(1, "Country is required").default("India"),
  status: z.enum(["active", "inactive"]).default("active"),
  remarks: z.string().trim().optional().nullable(),
});

export const updateBrandSchema = createBrandSchema.partial();

export const createModelSchema = z.object({
  brandId: z.string().uuid("Invalid Brand ID format"),
  modelName: z.string().trim().min(1, "Model name is required"),
  launchYear: z.number().int().min(2000).max(2100).default(new Date().getFullYear()),
  category: z.string().trim().min(1, "Category is required").default("Android Phone"),
  description: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
});

export const updateModelSchema = createModelSchema.partial();

export const createVariantSchema = z.object({
  modelId: z.string().uuid("Invalid Model ID format"),
  ram: z.string().trim().min(1, "RAM is required"),
  storage: z.string().trim().min(1, "Storage is required"),
  color: z.string().trim().min(1, "Color is required"),
  sku: z.string().trim().optional().nullable(),
  warrantyMonths: z.number().int().nonnegative().default(12),
  gstPercent: z.number().nonnegative().default(18.0),
  dimensions: z.string().trim().optional().nullable(),
  weight: z.string().trim().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
});

export const updateVariantSchema = createVariantSchema.partial();

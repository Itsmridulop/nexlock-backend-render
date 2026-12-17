import { z } from "zod";

export const createStaffSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100),
  email: z.string().trim().email("Invalid email format"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  permissions: z.array(z.string()).optional().default([]),
  status: z.enum(["active", "inactive", "pending"]).optional().default("active"),
});

export const updateStaffSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100).optional(),
  email: z.string().trim().email("Invalid email format").optional(),
  permissions: z.array(z.string()).optional(),
  status: z.enum(["active", "inactive", "pending"]).optional(),
});

export const queryStaffSchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  page: z.coerce.number().min(1).optional().default(1),
  limit: z.coerce.number().min(1).optional().default(10),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

export const resetPasswordSchema = z.object({
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const staffLoginSchema = z.object({
  email: z.string().trim().email("Invalid email format"),
  password: z.string().min(1, "Password is required"),
});


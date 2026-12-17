import { z } from "zod";

export const createUserSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100),
  email: z.string().trim().email("Invalid email format"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  roleId: z.string().min(1, "Role is required"),
  dealerId: z.string().optional().nullable(),
  status: z.enum(["active", "disabled", "pending"]).optional().default("active"),
  mfaEnabled: z.boolean().optional().default(false),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100).optional(),
  email: z.string().trim().email("Invalid email format").optional(),
  roleId: z.string().optional(),
  dealerId: z.string().optional().nullable(),
  status: z.enum(["active", "disabled", "pending"]).optional(),
  mfaEnabled: z.boolean().optional(),
});

export const queryUserSchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  roleId: z.string().optional(),
  dealerId: z.string().optional(),
  page: z.coerce.number().min(1).optional().default(1),
  limit: z.coerce.number().min(1).optional().default(10),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

export const resetPasswordSchema = z.object({
  password: z.string().min(6, "Password must be at least 6 characters"),
});

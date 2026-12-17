import { z } from "zod";

export const createRoleSchema = z.object({
  name: z.string().trim().min(2, "Role name must be at least 2 characters").max(100),
  description: z.string().trim().optional().default(""),
  permissions: z.array(z.string()).optional().default([]),
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().optional(),
  permissions: z.array(z.string()).optional(),
});

export const queryRoleSchema = z.object({
  search: z.string().optional(),
  page: z.coerce.number().min(1).optional().default(1),
  limit: z.coerce.number().min(1).optional().default(50),
});

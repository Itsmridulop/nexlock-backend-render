import { z } from "zod";

export const createEmiScheduleSchema = z.object({
  loanId: z.string().trim().min(1, "Loan ID is required"),
});

export const updateEmiSchema = z.object({
  status: z.enum([
    "Upcoming",
    "Due Today",
    "Paid",
    "Partial Paid",
    "Grace Period",
    "Overdue",
    "Waived",
    "Skipped",
    "Cancelled"
  ]).optional(),
  outstandingAmount: z.number().nonnegative().optional(),
  remarks: z.string().trim().optional(),
});

export const waiveEmiSchema = z.object({
  remarks: z.string().trim().min(1, "Remarks are required for waiving an EMI"),
});

export const addEmiNoteSchema = z.object({
  note: z.string().trim().min(1, "Note content cannot be empty"),
  category: z.enum([
    "COLLECTION",
    "REMINDER",
    "SYSTEM",
    "ADMIN",
    "GENERAL"
  ]).default("GENERAL").optional(),
});

import { z } from "zod";

export const createLoanSchema = z.object({
  customerId: z.string().trim().min(1, "Customer ID is required"),
  dealerId: z.string().trim().min(1, "Dealer is required"),
  principalAmount: z.number().positive("Principal amount must be positive"),
  downPayment: z.number().nonnegative("Down payment cannot be negative"),
  interestRate: z.number().nonnegative("Interest rate cannot be negative"),
  processingFee: z.number().nonnegative("Processing fee cannot be negative"),
  tenure: z.number().int().positive("Tenure must be a positive number of months"),
  emiAmount: z.number().positive("EMI amount must be positive"),
  loanStart: z.string().datetime({ message: "Invalid loan start date format" }).or(z.string().date()),
  loanEnd: z.string().datetime({ message: "Invalid loan end date format" }).or(z.string().date()),
  remarks: z.string().trim().optional(),
});

export const updateLoanSchema = createLoanSchema.partial().extend({
  status: z.enum([
    "Draft",
    "Pending Approval",
    "Approved",
    "Rejected",
    "Disbursed",
    "Active",
    "Grace Period",
    "Overdue",
    "Completed",
    "Defaulted",
    "Cancelled"
  ]).optional(),
});

export const changeStatusSchema = z.object({
  status: z.enum([
    "Draft",
    "Pending Approval",
    "Approved",
    "Rejected",
    "Disbursed",
    "Active",
    "Grace Period",
    "Overdue",
    "Completed",
    "Defaulted",
    "Cancelled"
  ], { required_error: "Status is required" }),
  remarks: z.string().trim().optional(),
});

export const addLoanNoteSchema = z.object({
  note: z.string().trim().min(1, "Note content cannot be empty"),
  category: z.enum([
    "COLLECTION",
    "REMINDER",
    "SYSTEM",
    "DEALER",
    "ADMIN",
    "GENERAL"
  ]).default("GENERAL").optional(),
});

export const addLoanDocumentSchema = z.object({
  documentType: z.enum([
    "Invoice",
    "Loan Agreement",
    "Promissory Note",
    "Insurance",
    "Warranty",
    "Delivery Note",
    "Other"
  ], { required_error: "Document type must be a valid configurable type" }),
  fileUrl: z.string().url("Invalid file URL"),
  publicId: z.string().trim().optional(),
  remarks: z.string().trim().optional(),
});

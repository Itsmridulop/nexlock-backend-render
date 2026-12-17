import { z } from "zod";

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters"),
  phone: z.string().trim().regex(/^\d{10}$/, "Phone number must be exactly 10 digits"),
  email: z.string().trim().email("Invalid email format").optional().or(z.literal("")),
  city: z.string().trim().min(2, "City must be at least 2 characters").optional().or(z.literal("")),
  dealerId: z.string().trim().min(1, "Assigned Dealer is required"),
  aadhaarNumber: z.string().trim().regex(/^\d{12}$/, "Aadhaar number must be exactly 12 digits").optional().or(z.literal("")),
  panNumber: z.string().trim().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i, "Invalid PAN number format").optional().or(z.literal("")),
  
  photoUrl: z.string().url("Invalid photo URL").optional().or(z.literal("")),
  photoPublicId: z.string().trim().optional(),
  capturedBy: z.string().trim().optional(),

  referenceName1: z.string().trim().optional().or(z.literal("")),
  referencePhone1: z.string().trim().optional().or(z.literal("")),
  referenceRelation1: z.string().trim().optional().or(z.literal("")),
  referenceName2: z.string().trim().optional().or(z.literal("")),
  referencePhone2: z.string().trim().optional().or(z.literal("")),
  referenceRelation2: z.string().trim().optional().or(z.literal("")),
});
export const updateCustomerSchema = createCustomerSchema.partial().extend({
  status: z.enum([
    "Lead",
    "Pending Verification",
    "KYC Pending",
    "Verified",
    "Loan Pending",
    "Loan Active",
    "Overdue",
    "Blacklisted",
    "Closed"
  ]).optional(),
});

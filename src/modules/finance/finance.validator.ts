import { z } from "zod";

export const receivePaymentSchema = z.object({
  loanId: z.string().trim().min(1, "Loan ID is required"),
  amountReceived: z.number().positive("Amount received must be a positive number"),
  paymentMode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "RAZORPAY", "STRIPE"]),
  paymentReference: z.string().trim().optional(),
  collectionDate: z.string().trim().optional(),
  collectedBy: z.string().trim().min(1, "Collector name is required"),
  remarks: z.string().trim().optional(),
});

import { z } from "zod";

export const createIosEnrollmentSessionSchema = z.object({
  deviceId: z.string().min(1, "deviceId is required"),
  loanId: z.string().min(1, "loanId is required"),
  // No udid field — it's discovered automatically from NanoMDM's TokenUpdate webhook event at
  // first check-in, not supplied up front. See AppleMdmProvider's doc comment.
});

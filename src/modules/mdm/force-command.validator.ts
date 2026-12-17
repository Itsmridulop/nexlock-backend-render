import { z } from "zod";

export const queueForceCommandSchema = z.object({
  deviceId: z.string().min(1, "deviceId is required"),
  commandType: z.enum(["FORCE_LOCK", "FORCE_UNLOCK", "FORCE_RELEASE", "FORCE_REENROLL"]),
});

export const ackForceCommandSchema = z.object({
  deviceId: z.string().min(1, "deviceId is required"),
  ackToken: z.string().min(1, "ackToken is required"),
  result: z.enum(["SUCCESS", "FAILED"]),
  error: z.string().optional(),
});

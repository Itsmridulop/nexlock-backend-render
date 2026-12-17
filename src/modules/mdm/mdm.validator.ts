import { z } from "zod";

export const handshakeSchema = z
  .object({
    enrollmentToken: z.string().optional(),
    otp: z.string().optional(),
    androidId: z.string().optional(),
    imei: z.string().optional(),
    serialNumber: z.string().optional(),
    deviceModel: z.string().optional(),
    manufacturer: z.string().optional(),
    androidVersion: z.string().optional(),
    sdkVersion: z.number().optional(),
    appVersion: z.string().optional(),
    timestamp: z.string().optional(),
    termsAccepted: z.boolean().optional(),
  })
  .refine((data) => data.enrollmentToken || data.otp, {
    message: "Must provide either enrollmentToken or otp",
    path: ["enrollmentToken"],
  });

export const heartbeatSchema = z.object({
  batteryLevel: z.number().min(0).max(100).optional(),
  isCharging: z.boolean().optional(),
  networkType: z.string().optional(),
  networkOperator: z.string().optional(),
  storageAvailableMb: z.number().optional(),
  storageTotalMb: z.number().optional(),
  ramAvailableMb: z.number().optional(),
  ramTotalMb: z.number().optional(),
  screenState: z.string().optional(),
  appVersion: z.string().optional(),
  timestamp: z.string().optional(),
  // FCM registration token, refreshed opportunistically on heartbeat — reuses the existing
  // heartbeat pipeline rather than adding a dedicated registration endpoint.
  fcmToken: z.string().optional(),
  simPresent: z.boolean().optional(),
  // Best-effort — see Device.phoneNumber comment in schema.prisma for why this is often null.
  phoneNumber: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  locationAccuracy: z.number().optional(),
});

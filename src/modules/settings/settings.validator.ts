import { z } from "zod";

export const updateSettingsSchema = z.object({
  // Section 1: General
  platformName: z.string().trim().min(1).max(100).optional(),
  companyLogo: z.string().trim().optional(),
  timezone: z.string().optional(),
  currency: z.string().optional(),
  dateFormat: z.string().optional(),
  // Section 2: Loan Settings
  defaultLoanDuration: z.number().int().min(1).max(360).optional(),
  gracePeriod: z.number().int().min(0).max(30).optional(),
  defaultPenalty: z.number().min(0).max(100).optional(),
  allowPartialPayments: z.boolean().optional(),
  autoCloseCompletedLoan: z.boolean().optional(),
  // Section 3: Notification Settings
  emailNotifications: z.boolean().optional(),
  smsNotifications: z.boolean().optional(),
  pushNotifications: z.boolean().optional(),
  // Section 4: Device Settings
  heartbeatInterval: z.number().int().min(1).max(1440).optional(),
  offlineTimeout: z.number().int().min(1).max(10080).optional(),
  locationUpdateInterval: z.number().int().min(1).max(1440).optional(),
  commandRetryCount: z.number().int().min(1).max(10).optional(),
  commandTimeout: z.number().int().min(10).max(3600).optional(),
  // Section 5: Security
  passwordPolicy: z.enum(["low", "medium", "high"]).optional(),
  sessionTimeout: z.number().int().min(5).max(1440).optional(),
  maxLoginAttempts: z.number().int().min(3).max(20).optional(),
  // Section 6: Audit
  auditLogRetention: z.number().int().min(30).max(3650).optional(),
  reportRetention: z.number().int().min(7).max(365).optional(),
  // Section 7: Dealer App Update
  dealerAppMinVersionCode: z.number().int().min(1).optional(),
  dealerAppLatestVersionCode: z.number().int().min(1).optional(),
  dealerAppLatestVersionName: z.string().trim().min(1).max(20).optional(),
  dealerAppPlayStoreUrl: z.string().trim().max(500).optional(),
  dealerAppUpdateMessage: z.string().trim().min(1).max(500).optional(),
});

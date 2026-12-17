import { z } from "zod";

export const createDealerSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100),
  contact: z.string().trim().min(3, "Contact name must be at least 3 characters").max(100),
  email: z.string().trim().email("Invalid email format"),
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits"),
  city: z.string().trim().min(2, "City must be at least 2 characters"),
  state: z.string().trim().length(2, "State must be a 2-letter code").toUpperCase(),
  creditLimit: z.coerce.number().nonnegative("Credit limit cannot be negative").optional().default(0),
  // Max devices this dealer may enroll, per platform — separate from creditLimit (₹
  // loan-financing headroom) and priced differently per platform (Android/iOS).
  androidEnrollmentLimit: z.coerce.number().int().nonnegative("Android device limit cannot be negative").optional().default(0),
  iosEnrollmentLimit: z.coerce.number().int().nonnegative("iOS device limit cannot be negative").optional().default(0),
  status: z.enum(["active", "pending", "suspended"]).optional().default("pending"),
  // Onboarding a dealer also creates their first dealer-app login in the same request —
  // there is no separate staff-management screen in the trimmed admin panel.
  staffEmail: z.string().trim().email("Invalid staff login email format"),
  staffPassword: z.string().min(6, "Staff login password must be at least 6 characters"),
});

export const updateDealerSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100).optional(),
  contact: z.string().trim().min(3, "Contact name must be at least 3 characters").max(100).optional(),
  email: z.string().trim().email("Invalid email format").optional(),
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits").optional(),
  city: z.string().trim().min(2, "City must be at least 2 characters").optional(),
  state: z.string().trim().length(2, "State must be a 2-letter code").toUpperCase().optional(),
  creditLimit: z.coerce.number().nonnegative("Credit limit cannot be negative").optional(),
  androidEnrollmentLimit: z.coerce.number().int().nonnegative("Android device limit cannot be negative").optional(),
  iosEnrollmentLimit: z.coerce.number().int().nonnegative("iOS device limit cannot be negative").optional(),
  status: z.enum(["active", "pending", "suspended"]).optional(),
});

export const setDistributorStatusSchema = z.object({
  isDistributor: z.boolean(),
});

export const setTestAccountStatusSchema = z.object({
  isTestAccount: z.boolean(),
});

// For a dealer linked under a distributor AFTER already operating independently — true keeps
// this dealer's pre-existing androidEnrollmentLimit/iosEnrollmentLimit and enrolled-device count
// out of the distributor's pool math and shown as 0/0 in the distributor's connector list, even
// though the dealer's real limit/usage is unchanged everywhere else. See
// DistributorService.getPoolState/listConnectors.
export const setDistributorQuotaExclusionSchema = z.object({
  excludeFromDistributorQuota: z.boolean(),
});

// Opt-in, per-dealer special case — true makes a device still PENDING but already tied to a
// real customer count toward this dealer's quota "used", in both the enrollment-limit gate and
// their own usage KPI. See the schema comment on Dealer.countPendingAssignedAsQuotaUsed.
export const setCountPendingAssignedAsQuotaUsedSchema = z.object({
  countPendingAssignedAsQuotaUsed: z.boolean(),
});

// Links an EXISTING, already-operating dealer under a distributor's quota pool as a connector —
// distinct from DistributorService.createConnector, which creates a brand-new dealer. A plain
// dealer (never a distributor itself) can be retroactively attached this way; distributorId is
// null to detach a dealer from its current distributor without deleting it.
export const setDealerDistributorLinkSchema = z.object({
  distributorId: z.string().trim().uuid().nullable(),
});

// The full set of toggleable per-dealer feature keys — see Dealer.enabledFeatures. Kept as one
// list here (not scattered across command.validator.ts too) so adding a new toggleable feature
// later is a one-line change in one place.
export const DEALER_FEATURE_KEYS = ["WALLPAPER_OVERLAY", "ALARM"] as const;

export const setDealerFeaturesSchema = z.object({
  enabledFeatures: z.array(z.enum(DEALER_FEATURE_KEYS)),
});

export const queryDealerSchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  page: z.coerce.number().min(1).optional().default(1),
  limit: z.coerce.number().min(1).optional().default(10),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

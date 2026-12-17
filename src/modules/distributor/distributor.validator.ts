import { z } from "zod";

// Mirrors createDealerSchema (dealer.validator.ts) minus the fields a connector dealer inherits
// implicitly from its distributor (tenant, status defaults) — androidEnrollmentLimit/
// iosEnrollmentLimit here are what's being carved out of the distributor's own pool, validated
// against remaining balance in DistributorService.createConnector, not by this schema.
export const createConnectorSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(100),
  contact: z.string().trim().min(3, "Contact name must be at least 3 characters").max(100),
  email: z.string().trim().email("Invalid email format"),
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits"),
  city: z.string().trim().min(2, "City must be at least 2 characters"),
  state: z.string().trim().length(2, "State must be a 2-letter code").toUpperCase(),
  androidEnrollmentLimit: z.coerce.number().int().nonnegative("Android quota cannot be negative").default(0),
  iosEnrollmentLimit: z.coerce.number().int().nonnegative("iOS quota cannot be negative").default(0),
  staffEmail: z.string().trim().email("Invalid staff login email format"),
  staffPassword: z.string().min(6, "Staff login password must be at least 6 characters"),
});

export const adjustConnectorQuotaSchema = z
  .object({
    androidEnrollmentLimit: z.coerce.number().int().nonnegative("Android quota cannot be negative").optional(),
    iosEnrollmentLimit: z.coerce.number().int().nonnegative("iOS quota cannot be negative").optional(),
  })
  .refine((data) => data.androidEnrollmentLimit !== undefined || data.iosEnrollmentLimit !== undefined, {
    message: "Provide at least one of androidEnrollmentLimit or iosEnrollmentLimit",
  });

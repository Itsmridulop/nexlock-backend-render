// Shared between dealer.service.ts (creates the first/admin staff login during dealer
// onboarding) and dealer-staff.service.ts (Dealer Admin adding team members from the app) —
// kept in one place so the two paths can't drift apart.

// Regular staff: everyday operational access only. Explicitly no staff.* permissions — this is
// what stops a regular staff member from onboarding more staff themselves.
export const DEFAULT_STAFF_PERMISSIONS = [
  "customer.read",
  "customer.write",
  "device.read",
  "device.write",
  "device.lock",
];

// The first login created when a dealer is onboarded — a "Dealer Admin" in practice, even
// though DealerStaff has no separate role table (it's a flat permissions array). Everything a
// regular staff member has, plus the ability to manage the dealer's own team.
export const DEALER_ADMIN_STAFF_PERMISSIONS = [
  ...DEFAULT_STAFF_PERMISSIONS,
  "staff.create",
  "staff.read",
  "staff.update",
  "staff.activate",
  "staff.deactivate",
  "staff.resetPassword",
];

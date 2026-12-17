/**
 * Device Management Provider abstraction.
 *
 * A single interface for "however devices get provisioned and policy-restricted," so the
 * Dealer App and backend REST API never depend on provider internals. There is one
 * implementation today — CurrentMdmProvider, real AOSP QR-based Device Owner provisioning
 * plus the on-device DeviceRestrictionPolicy/CommandDispatcher (nexlock-agent). Android
 * Enterprise/AMAPI was evaluated and formally rejected by Google for NexLock's use case
 * (dealer-controlled EMI device locking is prohibited under AMAPI's Permissible Usage
 * Policy) and is not coming back — this interface stays in place because it's still the
 * right seam between "how devices get owned" and everything else, not because another
 * provider is expected.
 *
 * Note what stays OUTSIDE this abstraction on purpose: the actual LOCK/UNLOCK command
 * trigger (FCM push + DeviceCommand queue + Agent ACK) is NexLock's own business logic, not
 * a device-management-provider concern — restriction application itself happens on-device
 * (DeviceRestrictionPolicy, CommandDispatcher), never pushed down from a provider's policy
 * API. That pipeline is unaffected by anything in this file.
 */

export type DeviceOwnerMode = "NONE" | "DEVICE_ADMIN" | "DEVICE_OWNER";

interface AospQrEnrollmentPayload {
  /** AOSP_QR is the standard Android ACTION_PROVISION_MANAGED_DEVICE QR schema (see
   * CurrentMdmProvider.generateEnrollmentPayload) — kept as a discriminant in case a second
   * Android provisioning mechanism (e.g. NFC) is ever added. */
  type: "AOSP_QR";
  qrPayload: string;
  otp?: string;
  enrollmentToken?: string;
  expiresAt: Date;
}

interface IosMobileConfigEnrollmentPayload {
  /** IOS_MOBILECONFIG is a signed-nothing, manually-installed .mobileconfig (SCEP + MDM
   * payloads) — the standard/BYOD enrollment mechanism, distinct from ABM's Automated Device
   * Enrollment (a later phase). See AppleMdmProvider.generateEnrollmentPayload. */
  type: "IOS_MOBILECONFIG";
  mobileConfigXml: string;
  expiresAt: Date;
}

export type EnrollmentPayload = AospQrEnrollmentPayload | IosMobileConfigEnrollmentPayload;

export interface DevicePolicyState {
  /** Should the Agent be protected from uninstall at the OS level. Applied on-device by
   * DeviceRestrictionPolicy right after handshake, not pushed by this provider. */
  uninstallProtected: boolean;
  /** Should the Agent be whitelisted to pin itself via LockTask when locked. Same
   * applied-on-device split as uninstallProtected. */
  kioskLockable: boolean;
}

export interface ProvisioningStatus {
  isManaged: boolean;
  ownerMode: DeviceOwnerMode;
  lastCheckIn: Date | null;
}

export interface GenerateEnrollmentParams {
  tenantId: string;
  dealerId: string;
  loanId: string;
  deviceId: string;
  imei: string;
  /** Apple device UDID — required by AppleMdmProvider, unused by CurrentMdmProvider (Android).
   * Must already be set on the Device row before calling; see the udid field's doc comment in
   * schema.prisma for why this is manually supplied rather than discovered in this phase. */
  udid?: string;
  /** Free dealer-typed text (Device.brandName) — used by CurrentMdmProvider to detect Redmi/
   * Poco and switch to the TestDPC-bootstrap QR path. Not a controlled catalog; matched
   * case-insensitively on substring, see CurrentMdmProvider.isRedmiOrPoco. */
  brandName?: string | null;
}

export interface DeviceManagementProvider {
  generateEnrollmentPayload(params: GenerateEnrollmentParams): Promise<EnrollmentPayload>;
  syncDevicePolicy(tenantId: string, deviceId: string, desiredState: DevicePolicyState): Promise<void>;
  getProvisioningStatus(tenantId: string, deviceId: string): Promise<ProvisioningStatus>;
  releaseDevice(tenantId: string, deviceId: string): Promise<void>;
}

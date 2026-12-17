import { DeviceManagementProvider } from "./device-management.types";
import { CurrentMdmProvider } from "./providers/current-mdm.provider";

/**
 * The single active provider. Android Enterprise/AMAPI was retired as an option entirely —
 * Google formally rejected NexLock's use case (dealer-controlled EMI device locking) under
 * AMAPI's Permissible Usage Policy — so there is nothing left to select between.
 * nexlock-agent's NexLockDeviceAdminReceiver plus this provider's AOSP QR provisioning
 * payload is the real, owned Device Owner mechanism now.
 */
export const deviceManagementProvider: DeviceManagementProvider = new CurrentMdmProvider();

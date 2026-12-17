import { z } from "zod";

export const queueCommandSchema = z.object({
  deviceId: z.string().min(1, "deviceId is required"),
  // RELEASE_DEVICE is normally created automatically by device-command.subscriber.ts when a
  // loan is paid off, but is allowed here too so it can be triggered and tested directly
  // through the same dealer/admin command pipeline as LOCK/UNLOCK.
  commandType: z.enum([
    "LOCK",
    "UNLOCK",
    "RELEASE_DEVICE",
    "WIFI_BLOCK",
    "WIFI_UNBLOCK",
    "BLUETOOTH_BLOCK",
    "BLUETOOTH_UNBLOCK",
    // Gated by Dealer.enabledFeatures — see CommandService.queueCommand. Not available to every
    // dealer by default, unlike every command type above.
    "WALLPAPER_OVERLAY",
    "WALLPAPER_OVERLAY_CLEAR",
    "ALARM",
    "ALARM_STOP",
    // Android-only, device.write-tier (not in rbac.middleware's lockTierCommands) — remote
    // remediation for a device already carrying the old broken email-based FRP recovery policy.
    // See CommandService.queueCommand's platform guard.
    "DISARM_FRP",
    // Admin-only (see requireCommandPermission) — re-opens/re-closes Developer Options on an
    // already-enrolled device. Deliberately not reachable by dealers: this is a support/
    // debugging override of a security control, not a day-to-day device action.
    "DEV_MODE_ENABLE",
    "DEV_MODE_DISABLE",
    // iOS-only, device.write-tier — remote remediation for a device still carrying the old
    // blanket allowAppRemoval:false Restrictions policy (blocked deleting every app, not just
    // ours). Re-applying also re-sends InstallApplication with Attributes.Removable:false (see
    // IosCommandService#deliverCommand), which Apple's own command reference confirms updates an
    // already-managed app rather than no-opping — so this fixes an already-enrolled device, not
    // just future ones. See CommandService.queueCommand's platform guard.
    "APPLY_RESTRICTIONS",
    // Android-only, device.write-tier — remote remediation for HeartbeatForegroundService having
    // been killed by an OEM battery manager (confirmed live: DEV-2026-002561's post-enrollment
    // notification stuck well past its 2-hour timeout because the foreground service that
    // enforces that deadline wasn't running, even though the device was still reachable via the
    // separate WorkManager heartbeat fallback). Push-wakes the device and restarts the service —
    // see CommandDispatcher's handler. See CommandService.queueCommand's platform guard.
    "RESTART_SYNC_SERVICE",
    // Admin-only, customer-requested override — permanently removes the one persistent
    // notification Android requires for the foreground sync service, at the cost of this
    // device's most reliable LOCK/UNLOCK delivery path and Wi-Fi/wallpaper self-healing (the
    // WorkManager periodic job and FCM push both stay active regardless — reduced reliability,
    // not a full loss of remote control). See CommandDispatcher's handler on the agent side.
    "DISABLE_SYNC_SERVICE",
    "ENABLE_SYNC_SERVICE",
  ]),
  payload: z.record(z.any()).optional(),
});

export const ackCommandSchema = z.object({
  status: z.enum(["SUCCESS", "FAILED", "NOT_SUPPORTED", "EXECUTING"]),
  result: z.record(z.any()).optional(),
  error: z.string().optional(),
  executedAt: z.string().optional(),
});

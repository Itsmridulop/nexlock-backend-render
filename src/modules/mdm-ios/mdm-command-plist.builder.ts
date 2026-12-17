import { randomUUID } from "node:crypto";
import plist from "plist";
import { config } from "../../config";
import { InternalServerError } from "../../utils/api-errors";

/**
 * The identifier of the nested AppLock profile InstallProfile embeds — computed deterministically
 * from deviceId so a later UNLOCK (RemoveProfile) always targets the exact same profile LOCK
 * installed, without needing to store anything new. Same deterministic-identifier pattern
 * AppleMdmProvider already uses for the enrollment profile's own payload identifiers. This is
 * specifically the OUTER (top-level Configuration) profile identifier — what RemoveProfile's
 * Identifier key actually references, distinct from the inner AppLock payload's own identifier.
 */
function appLockProfileIdentifier(deviceId: string): string {
  return `com.nexlock.mdm.applock.profile.${deviceId}`;
}

/**
 * The enrollment profile's own PayloadIdentifier — a constant, not deviceId-scoped, matching
 * AppleMdmProvider's ENROLLMENT_PROFILE_IDENTIFIER exactly (see that file's doc comment for why
 * it's constant rather than per-device). RELEASE_DEVICE's RemoveProfile targets this directly —
 * this is the one command in this file that acts on the enrollment profile itself rather than a
 * nested restriction/AppLock profile layered on top of it.
 */
const ENROLLMENT_PROFILE_IDENTIFIER = "com.nexlock.mdm.enrollment-profile";

/**
 * Deterministic identifier for the baseline Restrictions profile (see APPLY_RESTRICTIONS) —
 * same reasoning as appLockProfileIdentifier, though this profile is never removed in this
 * phase (RELEASE_DEVICE, which would be the natural place to lift it, isn't implemented for
 * iOS yet either).
 */
function restrictionsProfileIdentifier(deviceId: string): string {
  return `com.nexlock.mdm.restrictions.profile.${deviceId}`;
}

/** Wraps a built profile plist XML string as the Payload <data> of an InstallProfile command. */
function buildInstallProfileCommand(commandId: string, profileXml: string): string {
  return plist.build({
    Command: {
      RequestType: "InstallProfile",
      Payload: Buffer.from(profileXml, "utf8"),
    },
    CommandUUID: commandId,
  } as any);
}

/**
 * Translates NexLock's platform-agnostic commandType into the actual Apple MDM command plist.
 *
 * LOCK/UNLOCK map to Single App Mode (SAM), not DeviceLock/ClearPasscode (see the plan's
 * Decision 4/Revision 2) — real-device testing proved DeviceLock is trivially bypassed by the
 * customer's own Face ID/passcode, so it can't deliver an Android-Device-Owner-equivalent
 * enforced lock. There is no standalone "enable/disable SAM" command in Apple's MDM protocol
 * (confirmed against apple/device-management's own command list) — SAM is controlled entirely
 * through the AppLock configuration profile payload (com.apple.app.lock), installed/removed via
 * the standard InstallProfile/RemoveProfile commands:
 *
 * LOCK -> InstallProfile, whose Payload (<data>) is a nested .mobileconfig containing an AppLock
 * payload referencing IOS_LOCKSCREEN_APP_BUNDLE_ID. Per Apple's own spec this requires
 * supervision and persists across reboot; the customer cannot exit it themselves (no
 * passcode-based escape route, unlike DeviceLock) — only RemoveProfile lifts it.
 *
 * UNLOCK -> RemoveProfile, targeting that same nested profile's identifier. Clean and
 * unambiguous — unlike ClearPasscode, this has no side effect on the customer's own passcode.
 *
 * CommandUUID is deliberately set to our own DeviceCommand.id (not left for NanoMDM to
 * generate) — that makes correlating a later webhook Acknowledged event back to the right
 * DeviceCommand row a plain lookup by id, no extra mapping table needed (see
 * mdm-ios.webhook.service.ts).
 *
 * APPLY_RESTRICTIONS -> InstallProfile carrying a Restrictions profile (com.apple.applicationaccess).
 * This is a baseline, life-of-loan restriction — analogous to Android's
 * DeviceRestrictionPolicy.applyBaselineRestrictions() — applied once automatically when
 * enrollment completes (mdm-ios.webhook.service.ts#handleTokenUpdate), not tied to LOCK/UNLOCK
 * state, and also admin-reapplicable on demand (see command.service.ts/command.validator.ts) as
 * the remediation path for a device still carrying the old blanket policy below.
 *
 * allowAppRemoval USED TO be false here — real complaint from the field: that's blanket, it
 * blocks deleting ANY app on the device (WhatsApp, Instagram, everything), not just ours. The
 * actual, scoped protection against "customer deletes the lock-screen app to defeat LOCK" is
 * Apple's per-app InstallApplication Attributes.Removable:false (see buildInstallApplicationPlist
 * below) — confirmed in Apple's own command reference that re-sending InstallApplication to an
 * already-managed app UPDATES it rather than no-opping, so this is retroactively fixable on an
 * already-enrolled device via admin reapply, not just future enrollments. allowAppRemoval is now
 * left true (every other app installable/removable normally); only our own app is pinned down.
 */
export function buildCommandPlist(
  commandId: string,
  deviceId: string,
  commandType: "LOCK" | "UNLOCK" | "RELEASE_DEVICE" | "APPLY_RESTRICTIONS"
): string {
  switch (commandType) {
    case "LOCK": {
      if (!config.appleMdm.lockscreenAppBundleId) {
        throw new InternalServerError(
          "Cannot send LOCK: IOS_LOCKSCREEN_APP_BUNDLE_ID is not configured. Single App Mode " +
            "requires the lock-screen app's bundle ID to build the AppLock profile — the app " +
            "must also already be installed on the device (Apple Configurator or ABM Custom " +
            "App distribution) before this profile can take effect."
        );
      }

      const appLockProfile = {
        PayloadContent: [
          {
            App: { Identifier: config.appleMdm.lockscreenAppBundleId },
            PayloadIdentifier: `com.nexlock.mdm.applock.payload.${deviceId}`,
            PayloadType: "com.apple.app.lock",
            PayloadUUID: randomUUID(),
            PayloadVersion: 1,
            PayloadDisplayName: "NexLock Single App Mode",
          },
        ],
        PayloadDisplayName: "NexLock Device Lock",
        PayloadIdentifier: appLockProfileIdentifier(deviceId),
        PayloadType: "Configuration",
        PayloadUUID: randomUUID(),
        PayloadVersion: 1,
      };

      return buildInstallProfileCommand(commandId, plist.build(appLockProfile as any));
    }

    case "UNLOCK":
      return plist.build({
        Command: {
          RequestType: "RemoveProfile",
          Identifier: appLockProfileIdentifier(deviceId),
        },
        CommandUUID: commandId,
      } as any);

    case "APPLY_RESTRICTIONS": {
      const restrictionsProfile = {
        PayloadContent: [
          {
            // Was false — see this case's doc comment above for why that was wrong (blocked
            // deleting every app on the device, not just ours). Left explicit (true, not just
            // omitted) so a device still carrying the old blanket policy visibly gets it lifted
            // the moment this profile is re-sent, rather than silently inheriting whatever this
            // key happened to be before.
            allowAppRemoval: true,
            // Apple defaults a supervised device to blocking USB host pairing the moment ANY
            // Restrictions profile is installed, unless this key explicitly says otherwise —
            // confirmed the hard way: a freshly DEP-enrolled test device stopped showing the
            // "Trust This Computer?" prompt to any Mac at all once APPLY_RESTRICTIONS fired,
            // with no error on either side to explain it. Without this, nobody could ever
            // Xcode-sideload the lock-screen app (or do anything else requiring a host pairing)
            // onto a device post-enrollment.
            allowHostPairing: true,
            PayloadIdentifier: `com.nexlock.mdm.restrictions.payload.${deviceId}`,
            PayloadType: "com.apple.applicationaccess",
            PayloadUUID: randomUUID(),
            PayloadVersion: 1,
            PayloadDisplayName: "NexLock Baseline Restrictions",
          },
        ],
        PayloadDisplayName: "NexLock Device Restrictions",
        PayloadIdentifier: restrictionsProfileIdentifier(deviceId),
        PayloadType: "Configuration",
        PayloadUUID: randomUUID(),
        PayloadVersion: 1,
      };

      return buildInstallProfileCommand(commandId, plist.build(restrictionsProfile as any));
    }

    case "RELEASE_DEVICE":
      // Full unenrollment — RemoveProfile targeting the enrollment profile itself (not a nested
      // restriction/AppLock profile layered on top of it), mirroring Android's full Device Owner
      // clear on release. CheckOutWhenRemoved: true (set on the MDM payload at enrollment, see
      // AppleMdmProvider) means NanoMDM gets a CheckOut webhook event the moment this succeeds,
      // same as if the customer had removed the profile manually via Settings.
      return plist.build({
        Command: {
          RequestType: "RemoveProfile",
          Identifier: ENROLLMENT_PROFILE_IDENTIFIER,
        },
        CommandUUID: commandId,
      } as any);
  }
}

/**
 * Pushes the lock-screen app's live Managed App Configuration — the mechanism that lets the app
 * know whether it's actually locked without needing its own UDID or a backend network call
 * (neither is available to it, see nexlock-lockscreen-ios/README.md's own note on this exact
 * problem). Verified against apple/device-management's mdm/commands/settings.yaml: the
 * ApplicationConfiguration Settings item, not the similarly-named ManagedApplicationConfiguration
 * command (that one's a *query* for reading config back off the device, not a push). Sent
 * alongside LOCK/UNLOCK's InstallProfile/RemoveProfile — see command.service.ts — so the app's
 * on-screen state always tracks the real lock state, not just "was the app ever opened while
 * locked."
 */
export function buildApplicationConfigPlist(
  commandId: string,
  lockState: "locked" | "unlocked",
  // Only meaningful while locked — the app has no network/UDID access of its own (see
  // nexlock-lockscreen-ios/README.md), so this is the only channel it has for the same dealer
  // contact info Android's lock screen already shows via mdmService.getLockInfo(). Undefined
  // fields are simply omitted from Configuration rather than sent as empty strings, so the app's
  // "only show a card if there's something to show" logic works the same as Android's.
  contact?: { dealerName?: string | null; dealerPhone?: string | null; dealerEmail?: string | null; supportEmail?: string | null }
): string {
  if (!config.appleMdm.lockscreenAppBundleId) {
    throw new InternalServerError(
      "Cannot push ApplicationConfiguration: IOS_LOCKSCREEN_APP_BUNDLE_ID is not configured."
    );
  }

  const configuration: Record<string, string> = { lockState };
  if (contact?.dealerName) configuration.dealerName = contact.dealerName;
  if (contact?.dealerPhone) configuration.dealerPhone = contact.dealerPhone;
  if (contact?.dealerEmail) configuration.dealerEmail = contact.dealerEmail;
  if (contact?.supportEmail) configuration.supportEmail = contact.supportEmail;

  return plist.build({
    Command: {
      RequestType: "Settings",
      Settings: [
        {
          Item: "ApplicationConfiguration",
          Identifier: config.appleMdm.lockscreenAppBundleId,
          Configuration: configuration,
        },
      ],
    },
    CommandUUID: commandId,
  } as any);
}

/**
 * Installs the lock-screen app via VPP, no Apple ID or App Store login needed on-device.
 * Verified against apple/device-management's mdm/commands/application.install.yaml:
 * PurchaseMethod 1 specifically means "VPP app assignment" (vs. 0, which needs a redemption
 * code or an Apple ID session). The device must already have a VPP license assigned to this
 * iTunesStoreID before this can succeed — see vpp.client.ts#assignAppToSerial, called first in
 * mdm-ios.webhook.service.ts#handleTokenUpdate.
 *
 * Attributes.Removable: false is the real, scoped fix for "customer deletes the lock-screen app
 * to defeat LOCK" — Apple's own InstallApplication reference confirms this command updates an
 * already-managed app rather than no-opping, so re-sending this at an already-enrolled device
 * (admin-triggered APPLY_RESTRICTIONS reapply) retroactively pins the app down too, not just at
 * first install. This replaces the blanket allowAppRemoval:false Restrictions key, which used to
 * do this job but took every other app on the device down with it.
 */
export function buildInstallApplicationPlist(commandId: string, iTunesStoreId: string): string {
  return plist.build({
    Command: {
      RequestType: "InstallApplication",
      iTunesStoreID: Number(iTunesStoreId),
      Options: { PurchaseMethod: 1 },
      Attributes: { Removable: false },
    },
    CommandUUID: commandId,
  } as any);
}

/**
 * Releases a device held at Setup Assistant's "Awaiting Final Configuration" screen — required
 * once the DEP profile sets await_device_configured: true (see NANODEP_PROFILE_UUID's live
 * profile). Apple pauses Setup Assistant right after Remote Management enrollment and will NOT
 * let it continue to any later screen (including Apps & Data / Transfer from iPhone) until the
 * MDM server sends this command — without it, every DEP device would get stuck at that screen
 * forever. Sent once, after APPLY_RESTRICTIONS (and the VPP app install, if configured) are
 * already queued — see mdm-ios.webhook.service.ts#handleTokenUpdate — so the customer can't
 * reach a data-transfer screen before the baseline restrictions are in place.
 */
export function buildDeviceConfiguredPlist(commandId: string): string {
  return plist.build({
    Command: { RequestType: "DeviceConfigured" },
    CommandUUID: commandId,
  } as any);
}

/**
 * DeviceInformation query for BatteryLevel — the iOS equivalent of the one field from
 * Android's heartbeat this phase actually implements. Deliberately NOT one of buildCommandPlist's
 * commandTypes: it's not a dealer-triggered action and isn't tracked in DeviceCommand/command
 * history (it's routine telemetry, not an audit-worthy action, same reasoning Android's
 * heartbeat itself isn't logged as a "command"). Triggered opportunistically in
 * mdm-ios.webhook.service.ts at enrollment and after every command ack — there is no periodic
 * heartbeat mechanism for iOS the way Android has one, so battery/lastSeen only ever refresh at
 * moments we're already talking to the device for some other reason.
 *
 * Most of Android's other heartbeat fields have no iOS equivalent at all: ICCID (SIM) and
 * PhoneNumber were deprecated in iOS 16 and fully REMOVED in iOS 26 (confirmed against Apple's
 * current device-management spec) — not a gap in this implementation, an OS-level removal.
 * There's also no "currently on WiFi vs cellular" query.
 */
export function buildDeviceInfoQueryPlist(commandId: string): string {
  return plist.build({
    Command: {
      RequestType: "DeviceInformation",
      Queries: ["BatteryLevel"],
    },
    CommandUUID: commandId,
  } as any);
}

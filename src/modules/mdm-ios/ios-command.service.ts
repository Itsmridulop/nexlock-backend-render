import { randomUUID } from "node:crypto";
import { config } from "../../config";
import { logger } from "../../config/logger";
import { InternalServerError } from "../../utils/api-errors";
import { nexlockSupportContact } from "../../services/legal/legal-content";
import { buildApplicationConfigPlist, buildCommandPlist, buildInstallApplicationPlist } from "./mdm-command-plist.builder";
import { nanoMdmClient } from "./nanomdm.client";

export class IosCommandService {
  /**
   * The iOS counterpart to firebaseService.wakeDeviceForCommands() — but structurally
   * different, not just a platform-specific implementation of the same call: the device never
   * polls our REST API for iOS. NanoMDM speaks the actual MDM protocol to the phone directly;
   * this call just hands NanoMDM the plist and it takes it from there (queue + APNs push +
   * delivery). Acknowledgement arrives later via NanoMDM's webhook, not a device-initiated ACK
   * call to us — see mdm-ios.webhook.service.ts.
   */
  async deliverCommand(
    device: { id: string; udid: string | null; dealer?: { name: string; phone: string; email: string } | null },
    command: { id: string; commandType: "LOCK" | "UNLOCK" | "RELEASE_DEVICE" | "APPLY_RESTRICTIONS" }
  ): Promise<void> {
    if (!device.udid) {
      throw new InternalServerError(
        `Device ${device.id} is marked platform IOS but has no udid set — cannot deliver an MDM command to it.`
      );
    }

    const commandPlistXml = buildCommandPlist(command.id, device.id, command.commandType);
    await nanoMdmClient.enqueueCommand(device.udid, commandPlistXml);

    // LOCK/UNLOCK also push the app's live ApplicationConfiguration, so the lock-screen app's
    // on-screen state tracks reality instead of always showing "Device Locked" the moment it's
    // ever opened (see nexlock-lockscreen-ios/ContentView.swift). Fire-and-forget, no DeviceCommand
    // row — same reasoning as the battery query in mdm-ios.webhook.service.ts: this is a
    // best-effort side signal, not itself an audited command, so its own delivery failure
    // shouldn't fail the LOCK/UNLOCK action that already succeeded above.
    if (command.commandType === "LOCK" || command.commandType === "UNLOCK") {
      const lockState = command.commandType === "LOCK" ? "locked" : "unlocked";
      try {
        // Dealer contact only matters once actually locked — omitted on UNLOCK since the idle
        // screen never shows a contact card at all (see ContentView.swift). supportPhone is
        // deliberately left out here (unlike Android's getLockInfo, which sends both) — the iOS
        // screen shows support email only.
        const contact =
          lockState === "locked"
            ? {
                dealerName: device.dealer?.name,
                dealerPhone: device.dealer?.phone,
                dealerEmail: device.dealer?.email,
                supportEmail: nexlockSupportContact.supportEmail,
              }
            : undefined;
        const configPlistXml = buildApplicationConfigPlist(randomUUID(), lockState, contact);
        await nanoMdmClient.enqueueCommand(device.udid, configPlistXml);
      } catch (err) {
        logger.warn(
          { err: (err as Error).message, deviceId: device.id, lockState },
          "[IosCommandService] Failed to push ApplicationConfiguration alongside LOCK/UNLOCK"
        );
      }
    }

    // APPLY_RESTRICTIONS also re-sends InstallApplication for the lock-screen app itself —
    // Attributes.Removable:false (see buildInstallApplicationPlist) is the actual scoped fix for
    // "customer deletes our app to defeat LOCK" now that the Restrictions profile's
    // allowAppRemoval is left true for everything else. Apple's own command reference confirms
    // re-sending InstallApplication to an already-managed app updates it rather than no-opping,
    // so this is what makes admin-triggered reapply retroactively fix an already-enrolled device,
    // not just protect future ones. Fire-and-forget, same reasoning as the LOCK/UNLOCK pairing
    // above: APPLY_RESTRICTIONS' own delivery already succeeded, this is a best-effort companion.
    if (command.commandType === "APPLY_RESTRICTIONS" && config.vpp.lockscreenAppAdamId) {
      try {
        const installPlistXml = buildInstallApplicationPlist(randomUUID(), config.vpp.lockscreenAppAdamId);
        await nanoMdmClient.enqueueCommand(device.udid, installPlistXml);
      } catch (err) {
        logger.warn(
          { err: (err as Error).message, deviceId: device.id },
          "[IosCommandService] Failed to re-send InstallApplication alongside APPLY_RESTRICTIONS"
        );
      }
    }
  }
}

export const iosCommandService = new IosCommandService();

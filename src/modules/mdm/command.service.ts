import { prisma } from "../../config/db";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";
import { firebaseService } from "../../services/firebase/firebase.service";
import { iosCommandService } from "../mdm-ios/ios-command.service";

export class CommandService {
  /**
   * Dealer queues a new MDM command for an enrolled device.
   */
  async queueCommand(
    tenantId: string,
    userDealerId: string | undefined,
    actor: { userId: string; email: string },
    payload: {
      deviceId: string;
      // APPLY_RESTRICTIONS is queued automatically once iOS enrollment completes (see
      // mdm-ios.webhook.service.ts#handleTokenUpdate) AND is now also admin-triggerable directly
      // (see queueCommandSchema) as the remediation path for a device still carrying the old
      // blanket allowAppRemoval:false policy.
      commandType:
        | "LOCK"
        | "UNLOCK"
        | "RELEASE_DEVICE"
        | "APPLY_RESTRICTIONS"
        | "WIFI_BLOCK"
        | "WIFI_UNBLOCK"
        | "BLUETOOTH_BLOCK"
        | "BLUETOOTH_UNBLOCK"
        | "WALLPAPER_OVERLAY"
        | "WALLPAPER_OVERLAY_CLEAR"
        | "ALARM"
        | "ALARM_STOP"
        | "DISARM_FRP"
        | "DEV_MODE_ENABLE"
        | "DEV_MODE_DISABLE"
        | "RESTART_SYNC_SERVICE"
        | "DISABLE_SYNC_SERVICE"
        | "ENABLE_SYNC_SERVICE";
      payload?: Record<string, any>;
    }
  ) {
    const device = await prisma.device.findFirst({
      where: {
        id: payload.deviceId,
        tenantId,
        ...(userDealerId ? { dealerId: userDealerId } : {}),
        deletedAt: null,
      },
      include: { dealer: true },
    });

    if (!device) {
      throw new NotFoundException("Device not found or unauthorized for this dealer store.");
    }

    if (device.enrollmentStatus !== "ENROLLED") {
      throw new BadRequestException("Cannot queue command for a device that is not enrolled.");
    }

    if ((payload.commandType === "WIFI_BLOCK" || payload.commandType === "WIFI_UNBLOCK") && device.platform === "IOS") {
      throw new BadRequestException("Wi-Fi blocking is only supported on Android devices.");
    }

    if ((payload.commandType === "BLUETOOTH_BLOCK" || payload.commandType === "BLUETOOTH_UNBLOCK") && device.platform === "IOS") {
      throw new BadRequestException("Bluetooth blocking is only supported on Android devices.");
    }

    const isWallpaperOverlayCommand = payload.commandType === "WALLPAPER_OVERLAY" || payload.commandType === "WALLPAPER_OVERLAY_CLEAR";
    const isAlarmCommand = payload.commandType === "ALARM" || payload.commandType === "ALARM_STOP";

    if ((isWallpaperOverlayCommand || isAlarmCommand) && device.platform === "IOS") {
      throw new BadRequestException(`${isWallpaperOverlayCommand ? "Wallpaper overlay" : "Alarm"} is only supported on Android devices.`);
    }

    // Factory Reset Protection is an Android (DevicePolicyManager) concept — iOS has no
    // equivalent our agent can touch, and no iOS device could ever have the old broken
    // email-based policy armed in the first place.
    if (payload.commandType === "DISARM_FRP" && device.platform === "IOS") {
      throw new BadRequestException("DISARM_FRP is only supported on Android devices.");
    }

    // Developer Options / ADB are a DevicePolicyManager (Android) concept — no iOS equivalent.
    if ((payload.commandType === "DEV_MODE_ENABLE" || payload.commandType === "DEV_MODE_DISABLE") && device.platform === "IOS") {
      throw new BadRequestException("Developer mode toggling is only supported on Android devices.");
    }

    // Admin-triggered reapply is iOS-only plumbing (mdm-command-plist.builder.ts's
    // APPLY_RESTRICTIONS case + the paired InstallApplication resend below) — Android's
    // equivalent baseline restrictions are DeviceRestrictionPolicy.applyBaselineRestrictions(),
    // a different mechanism entirely, not reachable through this command type.
    if (payload.commandType === "APPLY_RESTRICTIONS" && device.platform !== "IOS") {
      throw new BadRequestException("APPLY_RESTRICTIONS is only supported on iOS devices.");
    }

    // HeartbeatForegroundService is Android-only infrastructure (see CommandDispatcher's
    // RESTART_SYNC_SERVICE handler) — iOS has no equivalent persistent process to restart.
    if (payload.commandType === "RESTART_SYNC_SERVICE" && device.platform === "IOS") {
      throw new BadRequestException("RESTART_SYNC_SERVICE is only supported on Android devices.");
    }

    if ((payload.commandType === "DISABLE_SYNC_SERVICE" || payload.commandType === "ENABLE_SYNC_SERVICE") && device.platform === "IOS") {
      throw new BadRequestException("Toggling the sync service is only supported on Android devices.");
    }

    // Opt-in per dealer, not available by default — see Dealer.enabledFeatures. The dealer/admin
    // UIs already hide these buttons when the flag is absent; this is the actual enforcement, in
    // case a stale client UI still shows them (or someone calls the API directly).
    if (isWallpaperOverlayCommand && !device.dealer.enabledFeatures.includes("WALLPAPER_OVERLAY")) {
      throw new BadRequestException("This dealer does not have the wallpaper overlay feature enabled.");
    }
    if (isAlarmCommand && !device.dealer.enabledFeatures.includes("ALARM")) {
      throw new BadRequestException("This dealer does not have the alarm feature enabled.");
    }

    // Create queued DeviceCommand record
    const command = await prisma.deviceCommand.create({
      data: {
        deviceId: device.id,
        commandType: payload.commandType,
        status: "QUEUED",
        payload: payload.payload || {},
        triggeredBy: actor.email,
      },
    });

    // Create DeviceTimeline event
    await prisma.deviceTimeline.create({
      data: {
        deviceId: device.id,
        category: "COMMAND",
        action: `mdm.command.${payload.commandType.toLowerCase()}.queued`,
        description: `MDM Command ${payload.commandType} queued by ${actor.email}`,
        actorEmail: actor.email,
        actorId: actor.userId,
        details: { commandId: command.id, commandType: payload.commandType },
      },
    });

    // Delivery branches by platform — everything above this line (scoping, DeviceCommand row,
    // DeviceTimeline entry) is shared, platform-agnostic business logic and stays that way.
    if (device.platform === "IOS") {
      // Structurally different from the Android path, not just a different transport: the
      // device never polls our REST API for iOS. This hands the actual MDM command plist to
      // NanoMDM directly (queue + APNs push + delivery all happen there); it does NOT fail
      // soft the way the Android FCM wake does — an iOS command that NanoMDM rejects (bad
      // UDID, sidecar unreachable, etc.) is a real failure the caller needs to see, since
      // there's no REST-poll fallback path to catch it later the way Android has.
      // WIFI_BLOCK/WIFI_UNBLOCK/BLUETOOTH_BLOCK/BLUETOOTH_UNBLOCK can never reach here — the
      // guards above already reject them for iOS devices — so this narrows back to the type
      // iosCommandService actually supports.
      await iosCommandService.deliverCommand(
        { id: device.id, udid: device.udid, dealer: device.dealer },
        { id: command.id, commandType: payload.commandType as "LOCK" | "UNLOCK" | "RELEASE_DEVICE" | "APPLY_RESTRICTIONS" }
      );
    } else {
      // Push-wake the Agent for immediate delivery instead of waiting on periodic polling.
      // Fails soft — the command is already durably queued regardless of push outcome.
      await firebaseService.wakeDeviceForCommands(device.fcmToken, device.id);
    }

    return command;
  }

  /**
   * Device agent polls for pending commands.
   */
  async getPendingCommands(deviceId: string) {
    const commands = await prisma.deviceCommand.findMany({
      where: {
        deviceId,
        status: { in: ["QUEUED", "SENT", "Pending"] },
      },
      orderBy: { createdAt: "asc" },
    });

    if (commands.length > 0) {
      const commandIds = commands.map((c) => c.id);
      await prisma.deviceCommand.updateMany({
        where: { id: { in: commandIds } },
        data: {
          status: "SENT",
          sentAt: new Date(),
        },
      });
    }

    return commands;
  }

  /**
   * Device agent submits execution ACK.
   */
  async acknowledgeCommand(
    deviceId: string,
    commandId: string,
    payload: {
      status: "SUCCESS" | "FAILED" | "NOT_SUPPORTED" | "EXECUTING";
      result?: Record<string, any>;
      error?: string;
      executedAt?: string;
    }
  ) {
    const command = await prisma.deviceCommand.findFirst({
      where: { id: commandId, deviceId },
    });

    if (!command) {
      throw new NotFoundException("Command record not found for this device.");
    }

    const now = new Date();
    const isSuccess = payload.status === "SUCCESS";
    const finalStatus = isSuccess ? "SUCCESS" : payload.status === "NOT_SUPPORTED" ? "FAILED" : "FAILED";

    const updatedCommand = await prisma.deviceCommand.update({
      where: { id: command.id },
      data: {
        status: finalStatus,
        completedAt: now,
        acknowledgedAt: now,
        response: (payload.result as any) || (payload.error ? { error: payload.error } : {}),
      },
    });

    // lastSeen updates unconditionally on any ack — success, failure, or a commandType with no
    // status branch below (e.g. APPLY_RESTRICTIONS) — the device clearly just communicated with
    // us either way. Previously this only happened inside specific per-commandType SUCCESS
    // branches, which meant "last seen" never refreshed at all for iOS devices past their
    // initial enrollment (no periodic heartbeat exists for iOS the way Android has one) except
    // on the rare commandType/outcome combinations that happened to touch it.
    await prisma.device.update({ where: { id: deviceId }, data: { lastSeen: now } });

    // Update Device status if LOCK/UNLOCK/RELEASE_DEVICE succeeded. RELEASE_DEVICE is
    // deliberately ack-gated here rather than set optimistically at command-creation time
    // (which is what device-command.subscriber.ts used to do) — the device isn't actually
    // released until it confirms clearDeviceOwnerApp() succeeded, same as LOCK/UNLOCK never
    // updated status until the device confirmed execution.
    if (isSuccess) {
      if (command.commandType === "LOCK") {
        await prisma.device.update({
          where: { id: deviceId },
          data: { status: "Locked" },
        });
      } else if (command.commandType === "UNLOCK") {
        await prisma.device.update({
          where: { id: deviceId },
          data: { status: "Assigned" },
        });
      } else if (command.commandType === "RELEASE_DEVICE") {
        // loanId/customerId are deliberately left as-is — same as the original
        // device-command.subscriber.ts behavior — preserving the historical link to which
        // loan/customer this device was released from, not just clearing it.
        // wifiBlocked/bluetoothBlocked/wallpaperOverlayActive are cleared here too — a released
        // device must come back fully normal, same as every other restriction RELEASE_DEVICE
        // already reverses. No equivalent flag for ALARM — it's fire-and-forget (auto-stops on
        // the device side after its own timeout), not a persisted toggle.
        await prisma.device.update({
          where: { id: deviceId },
          data: {
            status: "Released",
            enrollmentStatus: null,
            wifiBlocked: false,
            bluetoothBlocked: false,
            wallpaperOverlayActive: false,
          },
        });
      } else if (command.commandType === "WIFI_BLOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { wifiBlocked: true } });
      } else if (command.commandType === "WIFI_UNBLOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { wifiBlocked: false } });
      } else if (command.commandType === "BLUETOOTH_BLOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { bluetoothBlocked: true } });
      } else if (command.commandType === "BLUETOOTH_UNBLOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { bluetoothBlocked: false } });
      } else if (command.commandType === "WALLPAPER_OVERLAY") {
        await prisma.device.update({ where: { id: deviceId }, data: { wallpaperOverlayActive: true } });
      } else if (command.commandType === "WALLPAPER_OVERLAY_CLEAR") {
        await prisma.device.update({ where: { id: deviceId }, data: { wallpaperOverlayActive: false } });
      } else if (command.commandType === "DEV_MODE_ENABLE") {
        await prisma.device.update({ where: { id: deviceId }, data: { devModeEnabled: true } });
      } else if (command.commandType === "DEV_MODE_DISABLE") {
        await prisma.device.update({ where: { id: deviceId }, data: { devModeEnabled: false } });
      } else if (command.commandType === "DISABLE_SYNC_SERVICE") {
        await prisma.device.update({ where: { id: deviceId }, data: { syncServiceDisabled: true } });
      } else if (command.commandType === "ENABLE_SYNC_SERVICE") {
        await prisma.device.update({ where: { id: deviceId }, data: { syncServiceDisabled: false } });
      }
      // ALARM/ALARM_STOP: no Device-row state to update — see the comment above.
    }

    // Log DeviceTimeline event
    await prisma.deviceTimeline.create({
      data: {
        deviceId,
        category: "COMMAND",
        action: `mdm.command.${command.commandType.toLowerCase()}.${finalStatus.toLowerCase()}`,
        description: `MDM Command ${command.commandType} execution result: ${finalStatus}${payload.error ? ` (${payload.error})` : ""}`,
        actorEmail: "agent@system",
        actorId: "system",
        details: {
          commandId: command.id,
          status: finalStatus,
          error: payload.error,
        },
      },
    });

    return updatedCommand;
  }

  /**
   * Dealer fetches command history for a device.
   */
  async getDeviceCommandHistory(tenantId: string, userDealerId: string | undefined, deviceId: string) {
    const device = await prisma.device.findFirst({
      where: {
        id: deviceId,
        tenantId,
        ...(userDealerId ? { dealerId: userDealerId } : {}),
        deletedAt: null,
      },
    });

    if (!device) {
      throw new NotFoundException("Device not found or unauthorized.");
    }

    return prisma.deviceCommand.findMany({
      where: { deviceId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }
}

export const commandService = new CommandService();

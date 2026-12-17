import { randomUUID } from "node:crypto";
import { prisma } from "../../config/db";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";
import { firebaseService } from "../../services/firebase/firebase.service";

const ACK_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 48h — generous, since FCM delivery to a
// battery-restricted device can be delayed well past the usual near-instant case (see
// HeartbeatForegroundService's own doc comment on this exact class of OEM behavior).

const FORCE_COMMAND_TYPES = ["FORCE_LOCK", "FORCE_UNLOCK", "FORCE_RELEASE", "FORCE_REENROLL"] as const;
type ForceCommandType = (typeof FORCE_COMMAND_TYPES)[number];

export class ForceCommandService {
  /**
   * Emergency remediation path for a device unreachable via the normal DeviceCommand pipeline
   * (dead JWT — see ForceCommand's schema comment for the full 2026-10-29 incident this exists
   * for). Admin-triggered only, one device at a time — there is no automatic condition anywhere
   * that fires this, unlike the self-heal bug this is explicitly designed not to repeat.
   */
  async queueForceCommand(
    tenantId: string,
    actor: { userId: string; email: string },
    payload: { deviceId: string; commandType: ForceCommandType }
  ) {
    if (!FORCE_COMMAND_TYPES.includes(payload.commandType)) {
      throw new BadRequestException(`Unknown force command type: ${payload.commandType}`);
    }

    const device = await prisma.device.findFirst({
      where: { id: payload.deviceId, tenantId, deletedAt: null },
    });
    if (!device) {
      throw new NotFoundException("Device not found.");
    }
    if (device.platform !== "ANDROID") {
      throw new BadRequestException("Force commands are only supported on Android devices — iOS has no equivalent local execution path.");
    }
    if (!device.fcmToken) {
      throw new BadRequestException("This device has no registered FCM token on file — a push cannot be delivered to it at all.");
    }

    const ackToken = randomUUID();
    const expiresAt = new Date(Date.now() + ACK_TOKEN_TTL_MS);

    const record = await prisma.forceCommand.create({
      data: {
        deviceId: device.id,
        commandType: payload.commandType,
        ackToken,
        status: "PENDING",
        triggeredBy: actor.email,
        expiresAt,
      },
    });

    await prisma.deviceTimeline.create({
      data: {
        deviceId: device.id,
        category: "COMMAND",
        action: `force_command.${payload.commandType.toLowerCase()}.sent`,
        description: `Emergency ${payload.commandType} pushed by ${actor.email} (device unreachable via normal command pipeline).`,
        actorEmail: actor.email,
        actorId: actor.userId,
        details: { forceCommandId: record.id },
      },
    });

    const sent = await firebaseService.sendForceCommand(device.fcmToken, device.id, payload.commandType, ackToken);
    if (!sent) {
      // Not fatal — the record stays PENDING and can be retried by firing the same command
      // again (a fresh ForceCommand row, fresh token — this one simply never got delivered).
      // Surfaced to the caller so the admin UI can show "push failed to send" rather than
      // implying success.
      await prisma.forceCommand.update({ where: { id: record.id }, data: { status: "EXPIRED", error: "FCM send failed" } });
      throw new BadRequestException("Failed to send the push — this device's FCM token may be stale. Check the device timeline for details.");
    }

    return record;
  }

  /**
   * Deliberately unauthenticated — this device has no valid JWT to authenticate with, that's
   * the entire reason this exists. The one-time, single-use ackToken (generated here, embedded
   * in the push, never derived from or dependent on the device's own broken credential) IS the
   * authentication. A token that doesn't match a PENDING, unexpired ForceCommand for the
   * claimed deviceId is rejected outright.
   */
  async acknowledgeForceCommand(deviceId: string, ackToken: string, result: "SUCCESS" | "FAILED", error?: string) {
    const record = await prisma.forceCommand.findFirst({
      where: { deviceId, ackToken, status: "PENDING" },
    });
    if (!record) {
      // Doesn't leak whether the token exists for a DIFFERENT device, or existed but already
      // got used/expired — same error either way, nothing for a caller to learn from probing.
      throw new NotFoundException("No matching pending force command found for this device/token.");
    }
    if (record.expiresAt < new Date()) {
      await prisma.forceCommand.update({ where: { id: record.id }, data: { status: "EXPIRED" } });
      throw new BadRequestException("This force command has expired.");
    }

    await prisma.forceCommand.update({
      where: { id: record.id },
      data: { status: "ACKNOWLEDGED", result, error, acknowledgedAt: new Date() },
    });

    if (result === "SUCCESS") {
      // Mirrors exactly what the normal DeviceCommand ack-success branches already do for
      // LOCK/UNLOCK/RELEASE_DEVICE (see command.service.ts) — same Device-row state, same
      // audit trail shape, just reached via this channel instead.
      if (record.commandType === "FORCE_LOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { status: "Locked" } });
      } else if (record.commandType === "FORCE_UNLOCK") {
        await prisma.device.update({ where: { id: deviceId }, data: { status: "Assigned" } });
      } else if (record.commandType === "FORCE_RELEASE") {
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
      }
      // FORCE_REENROLL: no Device-row state to flip here — enrolledAt/enrollmentStatus update
      // naturally once the dealer actually completes a fresh handshake (the real confirmation
      // for this one), same as any other re-enrollment. This ack just confirms the device
      // reached the OTP screen, for visibility.
    }

    await prisma.deviceTimeline.create({
      data: {
        deviceId,
        category: "COMMAND",
        action: `force_command.${record.commandType.toLowerCase()}.${result.toLowerCase()}`,
        description: `Emergency ${record.commandType} execution result: ${result}${error ? ` (${error})` : ""}`,
        actorEmail: "agent@system",
        actorId: "system",
        details: { forceCommandId: record.id },
      },
    });

    return { commandType: record.commandType, result };
  }
}

export const forceCommandService = new ForceCommandService();

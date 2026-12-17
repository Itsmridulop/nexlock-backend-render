import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import plist from "plist";
import { prisma } from "../../config/db";
import { config } from "../../config";
import { logger } from "../../config/logger";
import { UnauthorizedException, InternalServerError } from "../../utils/api-errors";
import { commandService } from "../mdm/command.service";
import { buildDeviceConfiguredPlist, buildDeviceInfoQueryPlist, buildInstallApplicationPlist } from "./mdm-command-plist.builder";
import { nanoMdmClient } from "./nanomdm.client";
import { vppClient } from "./vpp.client";

/**
 * NanoMDM webhook event shape — field names taken directly from
 * github.com/micromdm/nanomdm/blob/main/service/webhook/event.go, not reconstructed from
 * general docs. Only the fields this handler actually reads are declared. raw_payload is the
 * base64-encoded raw MDM command-report body — needed to read DeviceInformation's
 * QueryResponses, which NanoMDM's typed AcknowledgeEvent struct doesn't surface as its own field.
 */
interface NanoMdmWebhookEvent {
  topic: string;
  checkin_event?: { udid?: string; raw_payload?: string };
  acknowledge_event?: { udid?: string; command_uuid?: string; status?: string; raw_payload?: string };
}

/**
 * Decodes a webhook event's base64 raw_payload into its parsed plist dict. Shared by
 * extractBatteryLevelPercent (Acknowledge events) and handleAuthenticate (Authenticate
 * check-in events) — both need the exact same defend-against-binary-plist guard, since neither
 * NanoMDM's typed event structs nor this backend handle bplist00-format bodies (see
 * AppleMdmProvider's prior art on this same limitation).
 */
function parseRawCheckinPlist(rawPayloadB64: string | undefined): any | undefined {
  if (!rawPayloadB64) return undefined;
  try {
    const rawPlistBytes = Buffer.from(rawPayloadB64, "base64");
    if (rawPlistBytes.subarray(0, 8).toString("ascii") === "bplist00") return undefined;
    return plist.parse(rawPlistBytes.toString("utf8"));
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "[MdmIosWebhookService] Failed to parse raw check-in plist");
    return undefined;
  }
}

/**
 * Extracts BatteryLevel from a DeviceInformation command's report, if this ack is one (detected
 * by the presence of QueryResponses — our own self-triggered battery queries never go through
 * DeviceCommand, so there's no commandType to switch on here the way handleAcknowledge does for
 * LOCK/UNLOCK/APPLY_RESTRICTIONS). Apple's spec types BatteryLevel as a string, not a number —
 * format isn't documented precisely, so this defensively treats a 0–1 value as a fraction and
 * anything else as an already-a-percentage number.
 */
function extractBatteryLevelPercent(rawPayloadB64: string | undefined): number | undefined {
  const parsed = parseRawCheckinPlist(rawPayloadB64) as any;
  if (!parsed) return undefined;
  const raw = parsed?.QueryResponses?.BatteryLevel;
  if (raw === undefined || raw === null) return undefined;
  const value = typeof raw === "number" ? raw : parseFloat(String(raw));
  if (Number.isNaN(value)) return undefined;
  return Math.round(value <= 1 ? value * 100 : value);
}

export class MdmIosWebhookService {
  /**
   * Verifies X-Hmac-Signature (base64 SHA-256 HMAC of the raw request body) against
   * NANOMDM_WEBHOOK_HMAC_KEY, matching NanoMDM's own WithHMACSecret implementation exactly
   * (service/webhook/service.go). Refuses to process anything if the key isn't configured or
   * doesn't match — an unverified webhook call is not a safe default to fall back to, since it
   * would let anyone flip DeviceCommand/Device status by just POSTing here.
   */
  verifySignature(rawBody: Buffer, signatureHeader: string | undefined): void {
    if (!config.appleMdm.webhookHmacKey) {
      throw new InternalServerError("NANOMDM_WEBHOOK_HMAC_KEY is not configured — refusing to process webhook events.");
    }
    if (!signatureHeader) {
      throw new UnauthorizedException("Missing X-Hmac-Signature header.");
    }

    const expected = createHmac("sha256", config.appleMdm.webhookHmacKey).update(rawBody).digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(signatureHeader, "base64");
    } catch {
      throw new UnauthorizedException("Malformed X-Hmac-Signature header.");
    }

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new UnauthorizedException("Invalid webhook signature.");
    }
  }

  /**
   * Fire-and-forget DeviceInformation battery query — no DeviceCommand row, no ack tracking by
   * us beyond extractBatteryLevelPercent picking up the response opportunistically whenever it
   * arrives. Failure here is routine telemetry, not a real error — logged and swallowed.
   */
  private async queryBatteryLevel(udid: string): Promise<void> {
    try {
      await nanoMdmClient.enqueueCommand(udid, buildDeviceInfoQueryPlist(randomUUID()));
    } catch (err) {
      logger.warn({ err: (err as Error).message, udid }, "[MdmIosWebhookService] Failed to enqueue battery query");
    }
  }

  async handleEvent(event: NanoMdmWebhookEvent): Promise<void> {
    switch (event.topic) {
      case "mdm.Authenticate":
        await this.handleAuthenticate(event.checkin_event);
        return;
      case "mdm.TokenUpdate":
        await this.handleTokenUpdate(event.checkin_event?.udid);
        return;
      case "mdm.Connect":
        await this.handleAcknowledge(event.acknowledge_event);
        return;
      case "mdm.CheckOut":
        await this.handleCheckOut(event.checkin_event?.udid);
        return;
      default:
        // GetToken, SetBootstrapToken, etc. — not needed to prove the LOCK/UNLOCK mechanism;
        // logged for visibility, not acted on.
        logger.debug({ topic: event.topic }, "[MdmIosWebhookService] Ignoring unhandled webhook topic");
    }
  }

  /**
   * DEP/zero-touch enrollment's matching step (Revision 3) — Authenticate is the very first
   * check-in a device sends, arriving moments before TokenUpdate, and per Apple's own spec
   * (mdm/checkin/authenticate.yaml) carries both UDID and SerialNumber. Unlike TokenUpdate,
   * NanoMDM's typed CheckinEvent doesn't surface SerialNumber as its own field — same situation
   * as BatteryLevel, parsed from raw_payload with the same helper.
   *
   * This is what lets a DEP-enrolling device (no EnrollmentSession, no pre-known UDID — see
   * ios-enrollment.service.ts#getDepMobileConfigXml) get matched to its real Device row by
   * serial number instead: the dealer already stocked that serial via assignDeviceToDepProfile.
   * By the time TokenUpdate fires right after, handleTokenUpdate's existing "find by udid"
   * lookup already succeeds — this handler runs first and claims the row, so no changes to
   * handleTokenUpdate's own logic were needed for DEP devices to enroll correctly. The
   * manual-flow (session-based) path is untouched: a manually-enrolling device's Authenticate
   * event simply won't match any unclaimed serial here and is silently ignored, falling through
   * to TokenUpdate's existing session-matching fallback exactly as before.
   */
  private async handleAuthenticate(event: NanoMdmWebhookEvent["checkin_event"]): Promise<void> {
    const parsed = parseRawCheckinPlist(event?.raw_payload) as any;
    if (!parsed) return;

    const serialNumber: string | undefined = parsed?.SerialNumber;
    const udid: string | undefined = parsed?.UDID;
    if (!serialNumber || !udid) return;

    const device = await prisma.device.findFirst({
      where: { platform: "IOS", serialNumber, udid: null, deletedAt: null },
    });
    if (!device) {
      // Not a DEP-assigned serial we know about — either a manual-flow enrollment (no serial
      // match expected) or a device we haven't stocked/assigned yet. Not an error either way.
      logger.debug({ serialNumber }, "[MdmIosWebhookService] Authenticate for unmatched serial — ignoring");
      return;
    }

    await prisma.device.update({ where: { id: device.id }, data: { udid } });
    logger.info({ serialNumber, udid, deviceId: device.id }, "[MdmIosWebhookService] Claimed iOS device via DEP Authenticate serial match");
  }

  /**
   * TokenUpdate is the iOS equivalent of Android's performHandshake completion — the device's
   * first real MDM check-in, carrying its APNs push token and, critically, its real UDID
   * (Apple never tells us this any earlier in the protocol — see AppleMdmProvider's doc
   * comment). Since we don't know the UDID ahead of time, first-ever TokenUpdate for a given
   * UDID "claims" the single most recent unclaimed (udid IS NULL) PENDING iOS EnrollmentSession
   * — a deliberate POC simplification that only works correctly with one dedicated test device
   * enrolling at a time, exactly as the runbook requires. This does not scale to concurrent
   * multi-device enrollment; that's an ABM-phase concern (ABM assigns known serials/UDIDs up
   * front, removing this ambiguity entirely).
   */
  private async handleTokenUpdate(udid: string | undefined): Promise<void> {
    if (!udid) return;

    let device = await prisma.device.findFirst({ where: { udid, platform: "IOS", deletedAt: null } });

    if (!device) {
      const session = await prisma.enrollmentSession.findFirst({
        where: { status: "PENDING", device: { platform: "IOS", udid: null, deletedAt: null } },
        orderBy: { createdAt: "desc" },
        include: { device: true },
      });

      if (!session) {
        logger.warn({ udid }, "[MdmIosWebhookService] TokenUpdate for unknown udid — no unclaimed PENDING iOS enrollment session to match it to");
        return;
      }

      device = await prisma.device.update({ where: { id: session.deviceId }, data: { udid } });
      logger.info({ udid, deviceId: device.id, sessionId: session.id }, "[MdmIosWebhookService] Claimed pending iOS enrollment session with real UDID");
    }

    const now = new Date();
    const isFirstEnrollment = device.enrollmentStatus !== "ENROLLED";

    if (isFirstEnrollment) {
      const session = await prisma.enrollmentSession.findFirst({
        where: { deviceId: device.id, status: "PENDING" },
        orderBy: { createdAt: "desc" },
      });
      if (session) {
        await prisma.enrollmentSession.update({
          where: { id: session.id },
          data: { status: "COMPLETED", consumedAt: now },
        });
      }

      await prisma.device.update({
        where: { id: device.id },
        data: { enrollmentStatus: "ENROLLED", enrolledAt: now, status: "Assigned", lastSeen: now },
      });

      await prisma.deviceTimeline.create({
        data: {
          deviceId: device.id,
          category: "ENROLLMENT",
          action: "mdm.ios.tokenupdate.completed",
          description: "iOS device completed MDM enrollment (TokenUpdate received)",
          actorEmail: "nanomdm@system",
          actorId: "system",
          details: { udid },
        },
      });
    } else {
      await prisma.device.update({ where: { id: device.id }, data: { lastSeen: now } });
    }

    // Restrictions + VPP install + DeviceConfigured are sent on EVERY TokenUpdate, not just the
    // first one that flips enrollmentStatus to ENROLLED. TokenUpdate on a supervised DEP device
    // fires whenever Setup Assistant re-runs (is_mdm_removable: false forces the device back
    // into our profile after any reset) — gating these on enrollmentStatus assumed CheckOut
    // always fires first to reset it to null, but confirmed live that a device can get reset
    // and go through Setup Assistant again while enrollmentStatus is still stuck at ENROLLED
    // from its prior enrollment (DEV-2026-001461: stuck at "Getting configuration from Nexus
    // Digital" forever, because this whole block was skipped and DeviceConfigured — the command
    // Setup Assistant is actually waiting on — never got resent). Re-sending these to an already
    // fully-configured device is a harmless no-op; never sending them to one that's mid-Setup-
    // Assistant strands it. Failure modes below (fail-soft vs. throw) are unchanged from before.
    try {
      await commandService.queueCommand(
        device.tenantId,
        device.dealerId,
        { userId: "system", email: "nanomdm@system" },
        { deviceId: device.id, commandType: "APPLY_RESTRICTIONS" }
      );
    } catch (err) {
      logger.error(
        { err: (err as Error).message, deviceId: device.id },
        "[MdmIosWebhookService] Failed to queue baseline APPLY_RESTRICTIONS after TokenUpdate"
      );
    }

    // Auto-install the lock-screen app via VPP, same timing as APPLY_RESTRICTIONS above — LOCK
    // has nothing to pin the screen to until this app is actually on the device. Silently
    // skipped (not an error) if VPP isn't configured yet — this stays inert until Apple approves
    // the Custom App and VPP licenses exist, without blocking enrollment itself in the meantime.
    // Requires Device.serialNumber, which every DEP-enrolled device has by construction (matched
    // by serial) but a manually-enrolled device might not — skipped rather than thrown for that
    // case too.
    if (config.vpp.sToken && config.vpp.lockscreenAppAdamId) {
      if (device.serialNumber) {
        try {
          await vppClient.assignAppToSerial(device.serialNumber);
          await nanoMdmClient.enqueueCommand(udid, buildInstallApplicationPlist(randomUUID(), config.vpp.lockscreenAppAdamId));
        } catch (err) {
          logger.error(
            { err: (err as Error).message, deviceId: device.id, serialNumber: device.serialNumber },
            "[MdmIosWebhookService] Failed to auto-install lock-screen app via VPP after TokenUpdate"
          );
        }
      } else {
        logger.warn({ deviceId: device.id }, "[MdmIosWebhookService] Skipping VPP auto-install — device has no serialNumber");
      }
    }

    // Releases Setup Assistant from "Awaiting Final Configuration" — see
    // buildDeviceConfiguredPlist's doc comment. Sent last, after APPLY_RESTRICTIONS and the
    // VPP install are already queued, so the customer can't reach any later Setup Assistant
    // screen (including Apps & Data / Transfer from iPhone) before both are in place. Not
    // wrapped as fail-soft like the blocks above — if this doesn't reach the device, it stays
    // stuck at that screen, which is a real problem worth throwing loudly for (NanoMDM retries
    // command delivery on its own regardless, this only affects whether we log it as an error
    // the moment TokenUpdate fires).
    try {
      await nanoMdmClient.enqueueCommand(udid, buildDeviceConfiguredPlist(randomUUID()));
    } catch (err) {
      logger.error(
        { err: (err as Error).message, deviceId: device.id },
        "[MdmIosWebhookService] Failed to send DeviceConfigured — device may be stuck at Awaiting Final Configuration"
      );
    }

    // Opportunistic battery refresh — no periodic heartbeat exists for iOS, so this is the
    // only moment (besides a command ack, see handleAcknowledge) battery/lastSeen ever update.
    await this.queryBatteryLevel(udid);
  }

  /**
   * mdm.Connect is NanoMDM's name for the "command and report results" event — the actual
   * command ACK. status is one of Apple's protocol values: "Acknowledged" (success), "Error" /
   * "CommandFormatError" (failure), or "Idle" / "NotNow" (just a check-in, no specific command
   * result — ignored here). command_uuid is our own DeviceCommand.id, since
   * mdm-command-plist.builder.ts sets CommandUUID to it directly — no separate mapping table
   * needed to correlate back.
   */
  private async handleAcknowledge(ack: NanoMdmWebhookEvent["acknowledge_event"]): Promise<void> {
    if (!ack?.udid || !ack.command_uuid) return;
    if (ack.status !== "Acknowledged" && ack.status !== "Error" && ack.status !== "CommandFormatError") return;

    const device = await prisma.device.findFirst({ where: { udid: ack.udid, platform: "IOS", deletedAt: null } });
    if (!device) {
      logger.warn({ udid: ack.udid }, "[MdmIosWebhookService] Acknowledge for unknown udid — no matching Device");
      return;
    }

    // Our own self-triggered battery queries (queryBatteryLevel) never create a DeviceCommand
    // row, so their acks would 404 against commandService.acknowledgeCommand's lookup — detect
    // and handle them here instead, before falling through to the real command-ack path.
    const batteryLevel = extractBatteryLevelPercent(ack.raw_payload);
    if (batteryLevel !== undefined) {
      await prisma.device.update({ where: { id: device.id }, data: { batteryLevel, lastSeen: new Date() } });
      return;
    }

    const isSuccess = ack.status === "Acknowledged";
    await commandService.acknowledgeCommand(device.id, ack.command_uuid, {
      status: isSuccess ? "SUCCESS" : "FAILED",
      error: isSuccess ? undefined : `NanoMDM reported command status: ${ack.status}`,
    });

    // Opportunistic refresh — piggyback on any real command ack to also pick up a fresh battery
    // reading, same reasoning as the TokenUpdate branch.
    await this.queryBatteryLevel(ack.udid);
  }

  private async handleCheckOut(udid: string | undefined): Promise<void> {
    if (!udid) return;
    const device = await prisma.device.findFirst({ where: { udid, platform: "IOS", deletedAt: null } });
    if (!device) return;

    await prisma.deviceTimeline.create({
      data: {
        deviceId: device.id,
        category: "MDM",
        action: "mdm.ios.checkout",
        description: "iOS device checked out (MDM profile removed on-device)",
        actorEmail: "nanomdm@system",
        actorId: "system",
        details: { udid },
      },
    });

    // RELEASE_DEVICE's RemoveProfile targets the enrollment profile itself — removing that is
    // what causes MDM un-enrollment, so the device checks out as an inherent side effect of
    // executing the command rather than sending a normal Acknowledged status for it first. That
    // meant a RELEASE_DEVICE we sent ourselves left its DeviceCommand stuck at QUEUED forever,
    // and device.status/enrollmentStatus never updated even though the device had genuinely
    // left management — confirmed live (F17CT3VUN6Y9 stayed "Assigned"/"ENROLLED" in our DB
    // after its RELEASE_DEVICE checked out). Resolve any command still waiting on this instead
    // of leaving it stuck.
    const pendingRelease = await prisma.deviceCommand.findFirst({
      where: { deviceId: device.id, commandType: "RELEASE_DEVICE", status: { in: ["QUEUED", "SENT", "PENDING"] } },
      orderBy: { createdAt: "desc" },
    });
    if (pendingRelease) {
      await commandService.acknowledgeCommand(device.id, pendingRelease.id, { status: "SUCCESS" });
      return;
    }

    // No pending RELEASE_DEVICE — this is a user-initiated checkout (Leave Remote Management),
    // not us releasing the loan. status is deliberately left untouched (the customer's loan/
    // ownership relationship hasn't changed, only the MDM technical state has), but
    // enrollmentStatus must drop to null: it's the exact gate handleTokenUpdate checks
    // (`enrollmentStatus !== "ENROLLED"`) to decide whether a check-in is a fresh enrollment
    // worth re-firing APPLY_RESTRICTIONS and the VPP app install for. Leaving it at "ENROLLED"
    // here would make the device's forced DEP re-enrollment after this (is_mdm_removable: false
    // means Setup Assistant re-enrolls it automatically once the device is DEP-eligible again)
    // silently look like a no-op to our own code — the profile would come back, but neither
    // restrictions nor the lock-screen app would get pushed again.
    await prisma.device.update({
      where: { id: device.id },
      data: { enrollmentStatus: null },
    });
  }
}

export const mdmIosWebhookService = new MdmIosWebhookService();

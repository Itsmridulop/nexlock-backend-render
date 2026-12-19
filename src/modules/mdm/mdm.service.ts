import jwt from "jsonwebtoken";
import { prisma } from "../../config/db";
import { config } from "../../config";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";
import { deviceManagementProvider } from "../device-management/device-management.provider";
import { defaultLockReason, nexlockSupportContact } from "../../services/legal/legal-content";
import { agentReleaseConfig, isAgentReleaseConfigured, isVersionNewer } from "../../services/agent-release/agent-release.config";
import { agentReleaseRedmiConfig, isAgentReleaseRedmiConfigured } from "../../services/agent-release/agent-release-redmi.config";
import { isRedmiOrPoco } from "../../utils/brand-detection";

export class MdmService {
  // TEMPORARY diagnostic — read-only, Super-Admin-gated at the route level. For tracing an
  // OTP-collision incident (two EnrollmentSessions drawing the same OTP, so the wrong device's
  // handshake consumed the other's session) after the generation-time fix in
  // CurrentMdmProvider. Lists raw session rows (including otp) for a dealer in a time window so
  // the colliding pair can be identified directly instead of guessing from timestamps. Remove
  // this method and its route once this specific incident is fully traced.
  async debugListEnrollmentSessions(tenantId: string, dealerId: string, fromIso: string, toIso: string) {
    return prisma.enrollmentSession.findMany({
      where: {
        tenantId,
        dealerId,
        createdAt: { gte: new Date(fromIso), lte: new Date(toIso) },
      },
      select: {
        id: true,
        deviceId: true,
        otp: true,
        enrollmentToken: true,
        status: true,
        createdAt: true,
        consumedAt: true,
        device: { select: { deviceCode: true, imei1: true, customerId: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * Redmi/Poco bootstrap flow only: nexlock-agent calls this right after
   * DevicePolicyManager.transferOwnership() hands it Device Owner from TestDPC, to recover the
   * enrollmentToken/otp it needs to complete the normal performHandshake() below — the admin
   * extras bundle TestDPC's own "Transfer ownership" screen sends is a hardcoded placeholder
   * (PickTransferComponentFragment.performTransfer in TestDPC's own source), not whatever was in
   * the original provisioning QR, so the agent has no other way to recover them post-transfer.
   * IMEI is the one identifier it can read locally and that was already known at enrollDevice()
   * time, before the QR was ever generated — this is a pure lookup, no session mutation; the
   * actual handshake/consumption still happens via the normal performHandshake() call the agent
   * makes immediately after, with the values this returns.
   */
  async claimBootstrapEnrollment(imei: string) {
    const device = await prisma.device.findFirst({ where: { imei1: imei } });
    if (!device) {
      throw new NotFoundException("No device found for this IMEI.");
    }

    const session = await prisma.enrollmentSession.findFirst({
      where: { deviceId: device.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (!session) {
      throw new BadRequestException("No pending enrollment session for this device.");
    }

    return {
      enrollmentToken: session.enrollmentToken,
      otp: session.otp,
      serverUrl: config.apiBaseUrl,
    };
  }

  /**
   * Validates enrollment token/OTP, binds Android agent, marks session COMPLETED, and issues DeviceToken.
   */
  async performHandshake(payload: {
    enrollmentToken?: string;
    otp?: string;
    androidId?: string;
    imei?: string;
    serialNumber?: string;
    deviceModel?: string;
    manufacturer?: string;
    androidVersion?: string;
    sdkVersion?: number;
    appVersion?: string;
    timestamp?: string;
    // Whether the customer tapped "I Agree" on the in-app Privacy Policy / Terms &
    // Conditions screen before this handshake was sent — see TermsAcceptanceActivity in
    // nexlock-agent. Recorded as a real consent timestamp (Device.termsAcceptedAt), not
    // just trusted as a boolean, since the app only calls this after acceptance anyway.
    termsAccepted?: boolean;
  }) {
    const whereOr: any[] = [];
    if (payload.enrollmentToken) whereOr.push({ enrollmentToken: payload.enrollmentToken });
    if (payload.otp) whereOr.push({ otp: payload.otp });

    // orderBy is defense-in-depth, not the real fix for OTP collisions — CurrentMdmProvider now
    // guarantees a freshly-generated OTP is unique among currently-PENDING sessions, closing the
    // actual hole. This just makes the (now much rarer) fallback deterministic — most recent
    // PENDING session wins — rather than whatever arbitrary order Postgres happens to return,
    // if a collision ever does slip through.
    const session = await prisma.enrollmentSession.findFirst({
      where: {
        OR: whereOr,
        status: "PENDING",
      },
      orderBy: { createdAt: "desc" },
      include: { device: true, loan: true },
    });

    if (!session) {
      throw new BadRequestException("Enrollment session is invalid, already consumed, or expired.");
    }

    if (session.expiresAt < new Date()) {
      await prisma.enrollmentSession.update({
        where: { id: session.id },
        data: { status: "EXPIRED" },
      });
      throw new BadRequestException("Enrollment session has expired. Please generate a new QR code.");
    }

    const now = new Date();

    // Mark Enrollment Session COMPLETED
    await prisma.enrollmentSession.update({
      where: { id: session.id },
      data: {
        status: "COMPLETED",
        consumedAt: now,
      },
    });

    // Update Device hardware and enrollment state
    const updatedDevice = await prisma.device.update({
      where: { id: session.deviceId },
      data: {
        enrollmentStatus: "ENROLLED",
        enrolledAt: now,
        status: "Assigned",
        androidVersion: payload.androidVersion || undefined,
        lastSeen: now,
        ...(payload.termsAccepted && { termsAcceptedAt: now }),
      },
    });

    // Create Device Timeline log
    await prisma.deviceTimeline.create({
      data: {
        deviceId: session.deviceId,
        category: "ENROLLMENT",
        action: "mdm.handshake.completed",
        description: `Android Agent enrolled successfully (Model: ${payload.deviceModel || "Android"}, Manufacturer: ${payload.manufacturer || "Generic"})`,
        actorEmail: "agent@system",
        actorId: "system",
        details: {
          androidId: payload.androidId,
          appVersion: payload.appVersion,
          sdkVersion: payload.sdkVersion,
        },
      },
    });

    // Policy Synchronization Layer: the actual restriction application happens on-device
    // (DeviceRestrictionPolicy, called by nexlock-agent's ProvisioningHandshakeWorker right
    // after this same handshake succeeds) — this call just logs the intent for diagnostics.
    await deviceManagementProvider.syncDevicePolicy(session.tenantId, session.deviceId, {
      uninstallProtected: true,
      kioskLockable: true,
    });

    // Issue 1-Year Device Authentication JWT Token
    const deviceToken = jwt.sign(
      {
        deviceId: session.deviceId,
        tenantId: session.tenantId,
        dealerId: session.dealerId,
        loanId: session.loanId,
        type: "device",
      },
      config.security.jwtSecret,
      { expiresIn: "365d" }
    );

    return {
      deviceToken,
      deviceId: session.deviceId,
      loanId: session.loanId,
      heartbeatInterval: 60, // seconds
      pollingInterval: 300,  // seconds
      serverTime: now.toISOString(),
      // The Agent schedules a one-time WorkManager task off this at enrollment — see
      // DeviceRestrictionPolicy/ProvisioningHandshakeWorker in nexlock-agent.
      notificationVisibilityMinutes: config.agentRelease.foregroundServiceNotificationMinutes,
    };
  }

  /**
   * Processes periodic heartbeat pings from authenticated Android Agent devices.
   */
  async processHeartbeat(
    deviceId: string,
    payload: {
      batteryLevel?: number;
      isCharging?: boolean;
      networkType?: string;
      networkOperator?: string;
      storageAvailableMb?: number;
      storageTotalMb?: number;
      ramAvailableMb?: number;
      ramTotalMb?: number;
      screenState?: string;
      appVersion?: string;
      timestamp?: string;
      fcmToken?: string;
      simPresent?: boolean;
      phoneNumber?: string;
      latitude?: number;
      longitude?: number;
      locationAccuracy?: number;
    }
  ) {
    // Only the fields this function reads (fallback values + brand), not all 63 device columns.
    const device = await prisma.device.findFirst({
      where: { id: deviceId, deletedAt: null },
      select: {
        batteryLevel: true,
        networkStatus: true,
        networkOperator: true,
        fcmToken: true,
        simPresent: true,
        phoneNumber: true,
        agentVersion: true,
        brandName: true,
      },
    });

    if (!device) {
      throw new NotFoundException("Device record not found or revoked.");
    }

    const now = new Date();
    const hasLocationFix = payload.latitude !== undefined && payload.longitude !== undefined;

    await prisma.device.update({
      where: { id: deviceId },
      // The result is unused: don't read the whole row back after every heartbeat.
      select: { id: true },
      data: {
        lastSeen: now,
        batteryLevel: payload.batteryLevel ?? device.batteryLevel,
        networkStatus: payload.networkType || device.networkStatus,
        networkOperator: payload.networkOperator || device.networkOperator,
        fcmToken: payload.fcmToken || device.fcmToken,
        simPresent: payload.simPresent ?? device.simPresent,
        phoneNumber: payload.phoneNumber || device.phoneNumber,
        agentVersion: payload.appVersion || device.agentVersion,
        ...(hasLocationFix && {
          lastLatitude: payload.latitude,
          lastLongitude: payload.longitude,
          lastLocationAccuracy: payload.locationAccuracy ?? null,
          lastLocationAt: now,
        }),
      },
    });

    // Tells this specific device whether a newer signed Agent build exists so it can silently
    // self-update (see AgentSelfUpdater.kt) — compares what THIS device just reported, not a
    // stale value from before this heartbeat, so a device that's already current never flaps
    // between "update available" and not across requests. Android-only (this endpoint has no
    // iOS equivalent — Agent self-update doesn't apply there), and only when a release is
    // actually configured and platform is reported as a real version string (a device that's
    // never reported one yet gets no update signal rather than an immediate forced install).
    //
    // Redmi/Poco devices (brandName, same free-text/substring match CurrentMdmProvider uses)
    // self-update against the separate agentReleaseRedmiConfig track instead — see its own doc
    // comment for why. Every other device's check is byte-for-byte what it was before this
    // branch existed.
    const isRedmiDevice = isRedmiOrPoco(device.brandName);
    const releaseConfig = isRedmiDevice ? agentReleaseRedmiConfig : agentReleaseConfig;
    const releaseConfigured = isRedmiDevice ? isAgentReleaseRedmiConfigured() : isAgentReleaseConfigured();
    const updateDownloadPath = isRedmiDevice ? "agent-apk-redmi" : "agent-apk";

    const updateAvailable =
      releaseConfigured &&
      Boolean(releaseConfig.version) &&
      Boolean(payload.appVersion) &&
      isVersionNewer(releaseConfig.version!, payload.appVersion);

    return {
      serverTime: now.toISOString(),
      heartbeatInterval: 60,
      status: "HEALTHY",
      updateAvailable,
      ...(updateAvailable && {
        latestAgentVersion: releaseConfig.version,
        // Was agentReleaseConfig.apkDownloadUrl (the raw origin URL, GitHub) — the same
        // unreliable multi-hop path that caused the dealer-app download saga this week. Our own
        // self-hosted caching endpoint (see agent-apk-cache.service.ts / mdm.controller.ts's
        // downloadAgentApk) exists specifically to avoid that; /get-app-info already points
        // dealers here for the same reason, this just never got the same fix.
        updateDownloadUrl: `${config.apiBaseUrl}/api/v1/mdm/${updateDownloadPath}`,
      }),
    };
  }

  /**
   * What the kiosk lock screen shows: why the device is locked, who to contact (the dealer,
   * looked up fresh rather than trusting anything the device cached), and the NexLock
   * escalation contact for when the dealer is unresponsive. Fetched by the Agent right when a
   * LOCK command executes and cached locally, so the screen still renders offline afterward.
   */
  async getLockInfo(deviceId: string) {
    const device = await prisma.device.findFirst({
      where: { id: deviceId, deletedAt: null },
      include: { dealer: true },
    });

    if (!device) {
      throw new NotFoundException("Device record not found or revoked.");
    }

    return {
      lockReason: defaultLockReason,
      dealerName: device.dealer?.name ?? null,
      dealerPhone: device.dealer?.phone ?? null,
      dealerEmail: device.dealer?.email ?? null,
      ...nexlockSupportContact,
    };
  }

  /**
   * Stores a step-by-step diagnostic trail from the device's own
   * applyBaselineRestrictions() run — see submitDiagnostics in mdm.controller.ts and the
   * corresponding comment in DeviceRestrictionPolicy.kt. One DeviceTimeline row per submission
   * (not per step) — `steps` is the full ordered list as a JSON blob in `details`, since this is
   * read by a human skimming one device's history, not queried per-step.
   */
  async submitDiagnostics(deviceId: string, context: string | undefined, steps: any) {
    const device = await prisma.device.findFirst({ where: { id: deviceId, deletedAt: null } });
    if (!device) {
      throw new NotFoundException("Device record not found or revoked.");
    }

    await prisma.deviceTimeline.create({
      data: {
        deviceId,
        category: "DIAGNOSTIC",
        action: "agent.restriction_diagnostics",
        description: `Baseline restriction diagnostic trail (${context ?? "unknown context"})`,
        actorEmail: "agent@system",
        actorId: "system",
        details: { context, steps } as any,
      },
    });
  }
}

export const mdmService = new MdmService();

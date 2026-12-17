import { randomInt, randomUUID } from "node:crypto";
import { config } from "../../../config";
import { prisma } from "../../../config/db";
import { logger } from "../../../config/logger";
import { agentReleaseConfig, isAgentReleaseConfigured } from "../../../services/agent-release/agent-release.config";
import { bootstrapApkConfig, isBootstrapApkConfigured } from "../../../services/agent-release/bootstrap-apk.config";
import { InternalServerError } from "../../../utils/api-errors";
import { isRedmiOrPoco } from "../../../utils/brand-detection";
import {
  DeviceManagementProvider,
  DevicePolicyState,
  EnrollmentPayload,
  GenerateEnrollmentParams,
  ProvisioningStatus,
} from "../device-management.types";

/** com.nexlock.agent/.service.NexLockDeviceAdminReceiver — must match nexlock-agent's manifest. */
const DEVICE_ADMIN_COMPONENT_NAME = "com.nexlock.agent/.service.NexLockDeviceAdminReceiver";

/** Google's official TestDPC — com.afwsamples.testdpc/.DeviceAdminReceiver. Used only as a
 * disposable Redmi/Poco bootstrap; see bootstrap-apk.config.ts doc comment. */
const BOOTSTRAP_DEVICE_ADMIN_COMPONENT_NAME = "com.afwsamples.testdpc/.DeviceAdminReceiver";


/**
 * The real, owned Device Owner mechanism (Android Enterprise/AMAPI is retired — see
 * device-management.provider.ts). generateEnrollmentPayload emits the standard Android AOSP
 * QR-provisioning schema: Setup Wizard, on a factory-reset device with nothing pre-installed,
 * downloads the Agent APK from PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION, verifies it
 * against PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM, installs it, grants it Device Owner, and
 * calls its DeviceAdminReceiver.onProfileProvisioningComplete with enrollmentToken/otp/serverUrl
 * passed through via PROVISIONING_ADMIN_EXTRAS_BUNDLE — nexlock-agent's
 * ProvisioningHandshakeWorker uses those to complete the same /mdm/enroll/handshake exchange
 * the manual OTP form already used.
 */
export class CurrentMdmProvider implements DeviceManagementProvider {
  async generateEnrollmentPayload(params: GenerateEnrollmentParams): Promise<EnrollmentPayload> {
    const useBootstrap = isRedmiOrPoco(params.brandName);

    if (!isAgentReleaseConfigured()) {
      throw new InternalServerError(
        "Cannot generate a Device Owner enrollment QR: AGENT_APK_DOWNLOAD_URL and " +
          "AGENT_APK_SIGNATURE_CHECKSUM are not configured. A signed Agent release must be " +
          "hosted and its checksum set before devices can be provisioned."
      );
    }
    if (useBootstrap && !isBootstrapApkConfigured()) {
      throw new InternalServerError(
        "Cannot generate a Redmi/Poco enrollment QR: BOOTSTRAP_APK_DOWNLOAD_URL and " +
          "BOOTSTRAP_APK_SIGNATURE_CHECKSUM are not configured."
      );
    }

    // mdm.service.ts's performHandshake() looks a pending EnrollmentSession up by bare OTP
    // match alone — no tenantId/dealerId/device scoping at all, since the customer's agent app
    // (manual-entry flow) only ever sends the 6-digit code itself, nothing else to disambiguate
    // with. With many dealers enrolling concurrently, two unrelated PENDING sessions sharing the
    // same randomly-generated OTP is a real collision, not just a theoretical one — confirmed on
    // a real device (DEV-2026-000812): its customer's phone handshake landed on a DIFFERENT
    // device's session that happened to have drawn the same OTP, leaving DEV-2026-000812 itself
    // stuck PENDING forever while the wrong device got activated. Rather than trying to
    // disambiguate the lookup after the fact (the agent genuinely has nothing else to send),
    // this closes the actual hole: guarantee the OTP is unique among currently-PENDING sessions
    // at generation time, so a collision can no longer happen in the first place. Expired/
    // consumed sessions don't count — reusing an OTP that's no longer live is fine.
    let otp: string;
    let attempts = 0;
    do {
      otp = String(randomInt(100000, 999999));
      attempts++;
      const collision = await prisma.enrollmentSession.findFirst({
        where: { otp, status: "PENDING" },
        select: { id: true },
      });
      if (!collision) break;
      logger.warn({ otp, attempts }, "[CurrentMdmProvider] OTP collision with a pending session, regenerating");
    } while (attempts < 10);

    const enrollmentToken = `ENR-${randomUUID()}`;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    const serverUrl = config.apiBaseUrl;

    // Points at our own /mdm/agent-apk redirect (see mdm.controller.ts), not
    // agentReleaseConfig.apkDownloadUrl directly — that indirection means already-issued QR
    // codes keep working even after the underlying hosted APK URL changes on the next release.
    // For Redmi/Poco, the QR instead targets the TestDPC bootstrap (/mdm/bootstrap-apk) — see
    // isRedmiOrPoco's doc comment. TestDPC installs the real nexlock-agent APK alongside itself
    // and hands off Device Owner via transferOwnership(); the enrollmentToken/otp/serverUrl here
    // are carried for traceability only — nexlock-agent actually recovers them post-transfer via
    // POST /mdm/bootstrap-claim (IMEI lookup), since TestDPC's own UI doesn't forward a custom
    // PersistableBundle through the transfer call.
    const qrPayloadData = useBootstrap
      ? {
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": BOOTSTRAP_DEVICE_ADMIN_COMPONENT_NAME,
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": bootstrapApkConfig.signatureChecksum,
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": `${serverUrl}/api/v1/mdm/bootstrap-apk`,
          "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": false,
          // Redmi/Poco bootstrap only: keep every system app enabled through provisioning so the
          // dealer doesn't have to manually re-enable 10-12 of them inside TestDPC. Without this,
          // Android's managed provisioning disables non-required system apps (dialer, SMS, camera,
          // SIM/carrier, etc.) when TestDPC becomes Device Owner.
          "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
          "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
            enrollmentToken,
            otp,
            serverUrl,
          },
        }
      : {
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": DEVICE_ADMIN_COMPONENT_NAME,
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": agentReleaseConfig.signatureChecksum,
          "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": `${serverUrl}/api/v1/mdm/agent-apk`,
          "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": false,
          "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
            enrollmentToken,
            otp,
            serverUrl,
          },
        };

    return {
      type: "AOSP_QR",
      qrPayload: JSON.stringify(qrPayloadData),
      otp,
      enrollmentToken,
      expiresAt,
    };
  }

  async syncDevicePolicy(tenantId: string, deviceId: string, desiredState: DevicePolicyState): Promise<void> {
    // Restriction application happens on-device, driven by the DeviceCommand pipeline and
    // DeviceRestrictionPolicy (nexlock-agent) right after the handshake — there is no
    // separate server-to-device policy-push call to make here, unlike AMAPI's Policy API.
    // Logged so a sync attempt is still visible for diagnostics.
    logger.debug(
      { tenantId, deviceId, desiredState },
      "[CurrentMdmProvider] syncDevicePolicy — restriction application is on-device, not server-pushed"
    );
  }

  async getProvisioningStatus(tenantId: string, deviceId: string): Promise<ProvisioningStatus> {
    return { isManaged: false, ownerMode: "NONE", lastCheckIn: null };
  }

  async releaseDevice(tenantId: string, deviceId: string): Promise<void> {
    // Nothing to release at the device-owner-policy level from the server side — restrictions
    // are lifted on-device by the UNLOCK command path (CommandDispatcher.executeUnlockCommand
    // in nexlock-agent), not pushed down from here. The actual RELEASE_DEVICE command flow
    // (device-command.subscriber.ts) is independent business logic, unaffected.
    logger.debug({ tenantId, deviceId }, "[CurrentMdmProvider] releaseDevice no-op");
  }
}

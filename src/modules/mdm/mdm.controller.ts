import { Request, Response } from "express";
import { mdmService } from "./mdm.service";
import { AuthenticatedDeviceRequest } from "../../middlewares/device-auth.middleware";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { ApiResponse } from "../../utils/api-response";
import { agentReleaseConfig, isAgentReleaseConfigured } from "../../services/agent-release/agent-release.config";
import { bootstrapApkConfig, isBootstrapApkConfigured } from "../../services/agent-release/bootstrap-apk.config";
import { agentReleaseRedmiConfig, isAgentReleaseRedmiConfigured } from "../../services/agent-release/agent-release-redmi.config";
import { ensureAgentApkCached } from "../../services/agent-release/agent-apk-cache.service";
import { BadRequestException, NotFoundException, InternalServerException } from "../../utils/api-errors";
import { logger } from "../../config/logger";

export class MdmController {
  // TEMPORARY — see mdmService.debugListEnrollmentSessions. Remove once the OTP-collision
  // incident this was added for is fully traced.
  public debugListEnrollmentSessions = async (req: Request, res: Response): Promise<void> => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.user!.role !== "Super Admin") {
      throw new BadRequestException("Only Super Admin can view this diagnostic.");
    }
    const { dealerId, from, to } = req.query as { dealerId?: string; from?: string; to?: string };
    if (!dealerId || !from || !to) {
      throw new BadRequestException("dealerId, from, and to query params are required.");
    }
    const data = await mdmService.debugListEnrollmentSessions(authReq.user!.tenantId, dealerId, from, to);
    ApiResponse.success(res, "Enrollment sessions retrieved", data, 200);
  };

  public performHandshake = async (req: Request, res: Response): Promise<void> => {
    const data = await mdmService.performHandshake(req.body);
    ApiResponse.success(res, "Device enrollment handshake successful", data, 200);
  };

  // Redmi/Poco bootstrap flow only — see MdmService.claimBootstrapEnrollment's doc comment.
  public claimBootstrapEnrollment = async (req: Request, res: Response): Promise<void> => {
    const { imei } = req.body as { imei?: string };
    if (!imei) {
      throw new BadRequestException("imei is required.");
    }
    const data = await mdmService.claimBootstrapEnrollment(imei);
    ApiResponse.success(res, "Bootstrap enrollment claimed", data, 200);
  };

  public processHeartbeat = async (req: AuthenticatedDeviceRequest, res: Response): Promise<void> => {
    const deviceId = req.device!.deviceId;
    const data = await mdmService.processHeartbeat(deviceId, req.body);
    ApiResponse.success(res, "Heartbeat telemetry acknowledged", data, 200);
  };

  public getLockInfo = async (req: AuthenticatedDeviceRequest, res: Response): Promise<void> => {
    const deviceId = req.device!.deviceId;
    const data = await mdmService.getLockInfo(deviceId);
    ApiResponse.success(res, "Lock info retrieved", data, 200);
  };

  // Diagnostic trail for applyBaselineRestrictions() — see its own comment in
  // DeviceRestrictionPolicy.kt. Built specifically because a screen-blink issue right after
  // enrollment (Samsung/Oppo, reported live, never reproduced on a test device) gave us zero
  // visibility into which of that function's ~10 DevicePolicyManager calls was actually
  // responsible. Best-effort from the device's side — a failure to submit this must never fail
  // enrollment itself, so this has no retry/blocking semantics on either side.
  public submitDiagnostics = async (req: AuthenticatedDeviceRequest, res: Response): Promise<void> => {
    const deviceId = req.device!.deviceId;
    const { context, steps } = req.body;
    await mdmService.submitDiagnostics(deviceId, context, steps);
    ApiResponse.success(res, "Diagnostics recorded", {}, 200);
  };

  // Stable, NexLock-owned URL embedded in the AOSP provisioning QR
  // (PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION) and used by the dealer app's own
  // activation flow (see shortlink.routes.ts's /get-app and /get-app-info). Used to just
  // 302-redirect straight to wherever agentReleaseConfig.apkDownloadUrl pointed (GitHub
  // Releases) — confirmed live as the cause of repeated incomplete/corrupted downloads across
  // multiple unrelated dealers, because GitHub's release-asset CDN is unreliable on Indian
  // ISPs even when the rest of the dealer's internet works fine. Now streams a locally cached,
  // validated copy instead, fetched from the origin once per cache miss (from this server's own
  // datacenter network, not the dealer's), so the dealer/device never talks to GitHub directly.
  public downloadAgentApk = async (req: Request, res: Response): Promise<void> => {
    if (!isAgentReleaseConfigured()) {
      throw new NotFoundException("No Agent release is currently configured for download.");
    }
    const version = agentReleaseConfig.version as string;
    let filePath: string;
    try {
      filePath = await ensureAgentApkCached(version, agentReleaseConfig.apkDownloadUrl as string);
    } catch (err) {
      logger.error({ err, version }, "[MdmController] Failed to serve Agent APK from cache/origin");
      throw new InternalServerException("Couldn't retrieve the protection app right now. Please try again shortly.");
    }
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="nexlock-agent-${version}.apk"`);
    // acceptRanges: false — confirmed live as a real regression this introduced: res.sendFile()
    // honors a client's Range header by default and replies 206 Partial Content with only part
    // of the file. The dealer app's downloader doesn't know it only got a byte range and writes
    // those partial bytes out as if they were the whole APK, which then (correctly) fails our
    // own ZIP-magic validation and shows "didn't download completely" — even though the file on
    // disk here is, and always was, complete and valid. GitHub's release CDN never triggered this
    // because it doesn't serve range requests the same way, so this never showed up before this
    // endpoint replaced the direct GitHub link. We always want the whole file in one response —
    // there's no resumable-download UI on the client side to make partial content useful here.
    // etag/lastModified: false — same story as acceptRanges above, caught live in server logs
    // right after that fix shipped: res.sendFile() also does conditional-GET caching by default
    // (ETag/Last-Modified), replying 304 Not Modified with an EMPTY body when a client sends a
    // matching If-None-Match/If-Modified-Since header. If the dealer's phone's networking stack
    // does this on a retry, it gets a 0-byte response it has no way to distinguish from "here's
    // the file," which (correctly) fails our size/ZIP-magic validation. We always want the full
    // file body in every response — there's no UI here that benefits from "unchanged, skip it."
    res.sendFile(filePath, { acceptRanges: false, etag: false, lastModified: false }, (err) => {
      if (err && !res.headersSent) {
        logger.error({ err, version }, "[MdmController] Failed to stream cached Agent APK");
      }
    });
  };

  // Redmi/Poco-only bootstrap DPC download — mirrors downloadAgentApk exactly (same caching,
  // same acceptRanges/etag/lastModified disabling, same reasoning). Embedded in the QR's
  // PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION only for devices CurrentMdmProvider
  // identifies as Redmi/Poco — see device.service.ts#enrollDevice.
  public downloadBootstrapApk = async (req: Request, res: Response): Promise<void> => {
    if (!isBootstrapApkConfigured()) {
      throw new NotFoundException("No bootstrap DPC release is currently configured for download.");
    }
    const version = bootstrapApkConfig.version as string;
    let filePath: string;
    try {
      filePath = await ensureAgentApkCached(
        version,
        bootstrapApkConfig.apkDownloadUrl as string,
        "bootstrap-apk"
      );
    } catch (err) {
      logger.error({ err, version }, "[MdmController] Failed to serve bootstrap APK from cache/origin");
      throw new InternalServerException("Couldn't retrieve the setup helper right now. Please try again shortly.");
    }
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="bootstrap-dpc-${version}.apk"`);
    res.sendFile(filePath, { acceptRanges: false, etag: false, lastModified: false }, (err) => {
      if (err && !res.headersSent) {
        logger.error({ err, version }, "[MdmController] Failed to stream cached bootstrap APK");
      }
    });
  };

  // Redmi/Poco-only nexlock-agent build — mirrors downloadAgentApk exactly, but deliberately
  // reads from the separate agentReleaseRedmiConfig (see its own doc comment for why this isn't
  // just agentReleaseConfig): the agent build Redmi/Poco devices receive via the TestDPC
  // ownership-transfer flow, and self-update to independently of every other brand.
  public downloadAgentApkRedmi = async (req: Request, res: Response): Promise<void> => {
    if (!isAgentReleaseRedmiConfigured()) {
      throw new NotFoundException("No Redmi/Poco Agent release is currently configured for download.");
    }
    const version = agentReleaseRedmiConfig.version as string;
    let filePath: string;
    try {
      filePath = await ensureAgentApkCached(
        version,
        agentReleaseRedmiConfig.apkDownloadUrl as string,
        "agent-redmi"
      );
    } catch (err) {
      logger.error({ err, version }, "[MdmController] Failed to serve Redmi Agent APK from cache/origin");
      throw new InternalServerException("Couldn't retrieve the protection app right now. Please try again shortly.");
    }
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="nexlock-agent-redmi-${version}.apk"`);
    res.sendFile(filePath, { acceptRanges: false, etag: false, lastModified: false }, (err) => {
      if (err && !res.headersSent) {
        logger.error({ err, version }, "[MdmController] Failed to stream cached Redmi Agent APK");
      }
    });
  };
}

export const mdmController = new MdmController();

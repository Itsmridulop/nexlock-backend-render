import { Router } from "express";
import { promises as fs } from "fs";
import { config } from "../config";
import { agentReleaseConfig, isAgentReleaseConfigured } from "../services/agent-release/agent-release.config";
import { ensureAgentApkCached } from "../services/agent-release/agent-apk-cache.service";
import { NotFoundException } from "../utils/api-errors";
import { asyncWrapper } from "../utils/async-wrapper";
import { logger } from "../config/logger";

/**
 * Short, hand-typeable redirect links for the manual (QR-failed) enrollment flow — a dealer
 * reads these off the RN app and types them into a phone or laptop browser by hand, so keeping
 * them off the long GitHub release / API paths directly affects how usable that flow is.
 */
const router = Router();

// Both routes below point at our own /api/v1/mdm/agent-apk (mdmController.downloadAgentApk)
// instead of agentReleaseConfig.apkDownloadUrl directly — that URL used to go straight to
// GitHub Releases, whose CDN is unreliable on Indian ISPs and was the confirmed cause of
// repeated incomplete/corrupted APK downloads for dealers. Our own endpoint caches a validated
// copy locally and serves from there instead. See mdm.controller.ts's downloadAgentApk.
router.get(
  "/get-app",
  asyncWrapper(async (req, res) => {
    if (!isAgentReleaseConfigured()) {
      throw new NotFoundException("No Agent release is currently configured for download.");
    }
    res.redirect(302, `${config.apiBaseUrl}/api/v1/mdm/agent-apk`);
  })
);

// Polled by nexlock-dealer-rn before in-app wireless activation (AdbActivationModule.activate())
// to decide whether its locally cached copy of the Agent APK is stale, instead of that app
// bundling its own copy as a static asset — which previously meant every Agent release also
// needed a dealer-app rebuild/redistribution just to pick it up.
router.get(
  "/get-app-info",
  asyncWrapper(async (req, res) => {
    if (!isAgentReleaseConfigured()) {
      throw new NotFoundException("No Agent release is currently configured for download.");
    }
    // Exact expected byte count — lets the dealer app validate a download by comparing sizes
    // instead of reading file content (see nexlock-dealer-rn's agent-apk.ts for why that content
    // read turned out to be the unreliable part, not the download itself). Best-effort: if the
    // cache isn't warm yet and fetching it now fails, the client still gets version/downloadUrl
    // and falls back to its own size-floor check rather than this endpoint failing outright.
    let size: number | null = null;
    try {
      const filePath = await ensureAgentApkCached(
        agentReleaseConfig.version as string,
        agentReleaseConfig.apkDownloadUrl as string
      );
      size = (await fs.stat(filePath)).size;
    } catch (err) {
      logger.error({ err }, "[get-app-info] Couldn't determine exact Agent APK size");
    }
    res.json({
      version: agentReleaseConfig.version ?? null,
      downloadUrl: `${config.apiBaseUrl}/api/v1/mdm/agent-apk`,
      size,
    });
  })
);

router.get(
  "/tool/mac",
  asyncWrapper(async (req, res) => {
    if (!config.activationTool.macUrl) {
      throw new NotFoundException("Activation tool download is not currently configured.");
    }
    res.redirect(302, config.activationTool.macUrl);
  })
);

router.get(
  "/tool/win",
  asyncWrapper(async (req, res) => {
    if (!config.activationTool.windowsUrl) {
      throw new NotFoundException("Activation tool download is not currently configured.");
    }
    res.redirect(302, config.activationTool.windowsUrl);
  })
);

router.get(
  "/tool/app",
  asyncWrapper(async (req, res) => {
    if (!config.activatorApp.downloadUrl) {
      throw new NotFoundException("Activator app download is not currently configured.");
    }
    res.redirect(302, config.activatorApp.downloadUrl);
  })
);

export default router;

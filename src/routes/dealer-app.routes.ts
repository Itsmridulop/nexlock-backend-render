import { Router } from "express";
import { SettingsService } from "../modules/settings/settings.service";
import { asyncWrapper } from "../utils/async-wrapper";
import { ApiResponse } from "../utils/api-response";
import { logger } from "../config/logger";

const router = Router();
const settingsService = new SettingsService();

// Public, unauthenticated — the dealer app calls this on every launch, before any login state
// is guaranteed to exist, to decide whether its own installed versionCode is still allowed to
// run at all (minSupportedVersionCode) or just has a newer, skippable version available
// (latestVersionCode). Mirrors the existing public GET /get-app-info pattern used for the
// Android agent APK.
router.get(
  "/dealer-app/version-info",
  asyncWrapper(async (_req, res) => {
    const info = await settingsService.getDealerAppVersionInfo();
    return ApiResponse.success(res, "Dealer app version info retrieved", info);
  })
);

// Public, unauthenticated — deliberately so, same reasoning as /dealer-app/version-info: the
// dealer app's wireless ADB activation flow (AdbActivationModule.kt — pairing, install, device
// owner setup) already captures the real underlying detail for every failure (raw adb output,
// real exceptions), but only ever showed a friendly, often-truncated version to the dealer and
// threw the rest away. Built specifically because "many dealers stuck on pairing, can't
// reproduce, no hardware access" made clear that every one of these errors needs to reach us
// automatically, not just the ones we happen to get handed a phone for. Logged (not stored in a
// table) so it's immediately searchable via Render's own log search, same tool already used
// throughout this investigation, rather than needing a new admin UI before this is useful at all.
router.post(
  "/dealer-app/activation-diagnostics",
  asyncWrapper(async (req, res) => {
    const { stage, code, rawDetail, imei, serialNumber, model, manufacturer, dealerCode } = req.body;
    logger.warn(
      { stage, code, rawDetail, imei, serialNumber, model, manufacturer, dealerCode },
      "[ActivationDiagnostic] dealer app activation failure"
    );
    return ApiResponse.success(res, "Diagnostic recorded");
  })
);

export default router;

import { config } from "../../config";

/**
 * Redmi/Poco-only bootstrap DPC config — see BOOTSTRAP_APK_* doc comment in config/env.ts for
 * why this exists. Deliberately a separate module from agent-release.config.ts even though the
 * shape is identical: these two APKs are conceptually unrelated (one is NexLock's own ongoing
 * Device Owner, the other a disposable bootstrap from Google), and keeping them separate avoids
 * any accidental cross-wiring between the two QR-generation code paths.
 */
export const bootstrapApkConfig = {
  apkDownloadUrl: config.bootstrapApk.apkDownloadUrl,
  signatureChecksum: config.bootstrapApk.signatureChecksum,
  version: config.bootstrapApk.version,
};

export function isBootstrapApkConfigured(): boolean {
  return Boolean(bootstrapApkConfig.apkDownloadUrl && bootstrapApkConfig.signatureChecksum);
}

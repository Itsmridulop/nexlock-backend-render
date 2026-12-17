import { config } from "../../config";

/**
 * Where the currently-shippable, signed nexlock-agent release APK lives, and the SHA-256
 * checksum of the certificate it's signed with. Real AOSP QR provisioning (see
 * CurrentMdmProvider.generateEnrollmentPayload) needs both: Setup Wizard downloads the APK
 * from apkDownloadUrl during provisioning on a factory-reset device with nothing pre-installed,
 * and verifies it against signatureChecksum before installing and granting Device Owner.
 *
 * These values change every time a new signed Agent build ships — update
 * AGENT_APK_DOWNLOAD_URL / AGENT_APK_SIGNATURE_CHECKSUM / AGENT_APK_VERSION as part of that
 * release process, not by editing this file.
 */
export const agentReleaseConfig = {
  apkDownloadUrl: config.agentRelease.apkDownloadUrl,
  signatureChecksum: config.agentRelease.signatureChecksum,
  version: config.agentRelease.version,
};

export function isAgentReleaseConfigured(): boolean {
  return Boolean(agentReleaseConfig.apkDownloadUrl && agentReleaseConfig.signatureChecksum);
}

/**
 * Plain "1.0.23" style numeric version strings only (no semver pre-release/build metadata) —
 * every real release so far fits that shape; a historical "-test" suffix just makes that part
 * compare as NaN, which safely falls through to "not newer" rather than throwing. Used by
 * MdmService.processHeartbeat to tell a reporting device whether AGENT_APK_VERSION is ahead of
 * what it's currently running.
 */
export function isVersionNewer(candidate: string, current: string | null | undefined): boolean {
  if (!current) return true;
  const a = candidate.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff > 0) return true;
    if (diff < 0) return false;
  }
  return false;
}

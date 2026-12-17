import { createWriteStream, promises as fs } from "fs";
import crypto from "crypto";
import path from "path";
import os from "os";
import { Readable } from "stream";
import { logger } from "../../config/logger";

/**
 * Serves the Agent APK from our own backend domain instead of handing dealers (or a
 * factory-reset device's Setup Wizard) a direct link to wherever it's actually hosted
 * (currently GitHub Releases).
 *
 * Why this exists: GitHub's release-asset CDN domain (release-assets.githubusercontent.com,
 * behind a signed/expiring redirect from github.com/.../releases/download/...) is well-known to
 * be throttled or unreachable on Indian mobile/broadband ISPs even when the rest of the
 * internet works fine for that user — confirmed by multiple dealers across different phone
 * brands all getting incomplete/corrupted downloads of the exact same file that downloads
 * cleanly from anywhere else. Fetching it once from here (a datacenter network, not a consumer
 * ISP) and re-serving it from our own domain removes that CDN as a point of failure for every
 * dealer and every factory-reset provisioning flow, without changing any already-issued QR code
 * or requiring a dealer-app release.
 */

const CACHE_DIR = path.join(os.tmpdir(), "nexlock-agent-apk-cache");
const MIN_PLAUSIBLE_APK_BYTES = 1_000_000;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

async function isLikelyValidApk(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (stat.size < MIN_PLAUSIBLE_APK_BYTES) return false;
    const fh = await fs.open(filePath, "r");
    try {
      const header = Buffer.alloc(4);
      await fh.read(header, 0, 4, 0);
      return header.equals(ZIP_MAGIC);
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

async function downloadToFile(sourceUrl: string, destPath: string): Promise<void> {
  const res = await fetch(sourceUrl);
  if (!res.ok || !res.body) {
    throw new Error(`Origin APK fetch failed: HTTP ${res.status}`);
  }
  // Random suffix, not just Date.now() — defense in depth alongside the in-flight-promise guard
  // in ensureAgentApkCached below, in case this ever gets called concurrently for the same
  // version from somewhere that isn't going through that guard.
  const tmpPath = `${destPath}.downloading-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  const writeStream = createWriteStream(tmpPath);
  await new Promise<void>((resolve, reject) => {
    // Node's global fetch() Response.body is a web ReadableStream; convert to a Node stream to pipe.
    const nodeStream = Readable.fromWeb(res.body as any);
    nodeStream.pipe(writeStream);
    nodeStream.on("error", reject);
    writeStream.on("error", reject);
    writeStream.on("finish", resolve);
  });
  await fs.rename(tmpPath, destPath);
}

// Confirmed live as a real bug: right after a Render restart (cache empty), several dealers
// retrying around the same moment all see a cache miss simultaneously and each independently
// started its own fetch-write-rename sequence — no two downloads corrupt each other directly
// (each used its own tmp path once the random-suffix fix above landed), but the LAST one to
// finish its rename always wins, so a request that started downloading, then had its own
// completed, valid file silently replaced mid-flight by a slower concurrent download that
// hadn't fully arrived yet (or that failed origin validation) could still end up serving/caching
// a bad file. This map makes every concurrent request for the same version await one shared
// in-flight download instead of racing independent ones.
const inFlightFetches = new Map<string, Promise<string>>();

/**
 * Ensures a validated local copy of the given version is on disk (downloading from `sourceUrl`
 * if missing or if a previous attempt left a corrupt/truncated file) and returns its absolute
 * path. Cache lives in the OS temp dir — ephemeral across a Render restart/redeploy by design;
 * the first request after a restart pays one real fetch, everything after that is served
 * straight off local disk.
 */
export async function ensureAgentApkCached(
  version: string,
  sourceUrl: string,
  cacheKeyPrefix = "nexlock-agent"
): Promise<string> {
  const targetPath = path.join(CACHE_DIR, `${cacheKeyPrefix}-${version}.apk`);
  const inFlightKey = `${cacheKeyPrefix}-${version}`;

  if (await isLikelyValidApk(targetPath)) {
    return targetPath;
  }

  const existing = inFlightFetches.get(inFlightKey);
  if (existing) {
    return existing;
  }

  const fetchPromise = (async () => {
    logger.info({ version, sourceUrl }, "[AgentApkCache] Fetching APK from origin to refresh local cache");
    await downloadToFile(sourceUrl, targetPath);

    if (!(await isLikelyValidApk(targetPath))) {
      await fs.unlink(targetPath).catch(() => {});
      throw new Error("Downloaded APK failed validation (wrong size or not a valid ZIP/APK)");
    }

    return targetPath;
  })();
  inFlightFetches.set(inFlightKey, fetchPromise);

  try {
    return await fetchPromise;
  } finally {
    // Always clear, success or failure — a failed fetch must not permanently wedge this version
    // so the next request can try again, and a succeeded one has no further use for the entry
    // (the isLikelyValidApk check above short-circuits future calls once the file is on disk).
    inFlightFetches.delete(inFlightKey);
  }
}

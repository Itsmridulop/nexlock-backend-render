import Redis from "ioredis";
import { logger } from "../../config/logger";

/**
 * Collects Android agents that present a device token for a device this database doesn't have.
 * After the AWS outage (Dec 2026) phones enrolled on AWS keep polling api.nexusdig.in, which now
 * points here; their rows only exist in the unreachable RDS. Their token names the device, dealer
 * and loan, so recording it here gives the list needed to re-create those rows. Read-only towards
 * the phone: the request still gets its normal 401.
 *
 * shortcut: recovery tool for the AWS outage; delete this file, its hook in device-auth and the
 * /mdm/orphan-devices route once those devices are re-created or re-enrolled.
 */

export interface OrphanDevice {
  deviceId: string;
  tenantId: string | null;
  dealerId: string | null;
  loanId: string | null;
  /** true: token signed with our JWT secret; false: signature didn't verify (other secret / expired). */
  tokenVerified: boolean;
  firstSeen: string;
  lastSeen: string;
}

const HASH_KEY = "orphan-devices";
const WRITE_EVERY_MS = 5 * 60 * 1000;
// Unverified tokens are recorded too, so cap the list: garbage tokens can't grow it unbounded.
const MAX_ENTRIES = 20_000;

const lastWrite = new Map<string, number>();
const memory = new Map<string, OrphanDevice>();
let redis: Redis | null = null;

function client(): Redis | null {
  if (redis || !process.env.REDIS_URL) return redis;
  redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 2000, lazyConnect: false });
  redis.on("error", () => {});
  return redis;
}

/** Fire-and-forget: never awaited on the request path, never throws. */
export function recordOrphanDevice(payload: any, tokenVerified: boolean): void {
  const deviceId = typeof payload?.deviceId === "string" ? payload.deviceId : null;
  if (!deviceId || payload?.type !== "device") return;
  if (!memory.has(deviceId) && memory.size >= MAX_ENTRIES) return;

  const now = Date.now();
  if (now - (lastWrite.get(deviceId) ?? 0) < WRITE_EVERY_MS) return;
  lastWrite.set(deviceId, now);

  const nowIso = new Date(now).toISOString();
  const prev = memory.get(deviceId);
  const entry: OrphanDevice = {
    deviceId,
    tenantId: payload.tenantId ?? null,
    dealerId: payload.dealerId ?? null,
    loanId: payload.loanId ?? null,
    tokenVerified,
    firstSeen: prev?.firstSeen ?? nowIso,
    lastSeen: nowIso,
  };
  memory.set(deviceId, entry);
  if (!prev) logger.warn(entry, "[OrphanDevice] token for a device not in this database");

  const r = client();
  if (!r) return;
  r.hget(HASH_KEY, deviceId)
    .then((existing) => {
      const firstSeen = existing ? (JSON.parse(existing) as OrphanDevice).firstSeen : entry.firstSeen;
      return r.hset(HASH_KEY, deviceId, JSON.stringify({ ...entry, firstSeen }));
    })
    .catch(() => {});
}

export async function listOrphanDevices(): Promise<OrphanDevice[]> {
  const r = client();
  const fromRedis: OrphanDevice[] = [];
  if (r) {
    try {
      const all = await r.hgetall(HASH_KEY);
      for (const v of Object.values(all)) fromRedis.push(JSON.parse(v));
    } catch {
      // fall back to this process's memory below
    }
  }
  const byId = new Map<string, OrphanDevice>(fromRedis.map((d) => [d.deviceId, d]));
  for (const d of memory.values()) if (!byId.has(d.deviceId)) byId.set(d.deviceId, d);
  return [...byId.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

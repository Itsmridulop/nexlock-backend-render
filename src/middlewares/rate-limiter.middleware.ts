import rateLimit, { Store, ClientRateLimitInfo, Options } from "express-rate-limit";
import Redis from "ioredis";
import { config } from "../config";
import { ApiResponse } from "../utils/api-response";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6380";

// Same Redis-first, in-memory-fallback pattern used by CacheService and QueueManager —
// without this, each autoscaled instance tracked its own counters, silently doubling the
// effective per-IP limit whenever a second instance came up.
class HybridRateLimitStore implements Store {
  private windowMs: number;
  private redis: Redis | null = null;
  private isRedisConnected = false;
  private memoryHits: Map<string, { count: number; resetAt: number }> = new Map();

  constructor(windowMs: number) {
    this.windowMs = windowMs;
    try {
      this.redis = new Redis(REDIS_URL, {
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        retryStrategy: (times) => (times > 2 ? null : Math.min(times * 100, 1000)),
      });
      this.redis.on("connect", () => {
        this.isRedisConnected = true;
      });
      this.redis.on("error", () => {
        this.isRedisConnected = false;
      });
    } catch {
      this.redis = null;
    }
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    if (this.isRedisConnected && this.redis) {
      try {
        const redisKey = `ratelimit:${key}`;
        // One round trip instead of three on every request; the expiry is only set on the
        // window's first hit (or if a key somehow lost its TTL), exactly as before.
        const [[incrErr, countRaw], [ttlErr, ttlRaw]] = (await this.redis
          .multi()
          .incr(redisKey)
          .pttl(redisKey)
          .exec()) as [Error | null, unknown][];
        if (incrErr || ttlErr) throw incrErr || ttlErr;
        const count = Number(countRaw);
        let ttl = Number(ttlRaw);
        if (count === 1 || ttl < 0) {
          await this.redis.pexpire(redisKey, this.windowMs);
          ttl = this.windowMs;
        }
        return {
          totalHits: count,
          resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)),
        };
      } catch {
        // Fall through to in-memory on any Redis error.
      }
    }
    return this.incrementInMemory(key);
  }

  private incrementInMemory(key: string): ClientRateLimitInfo {
    const now = Date.now();
    const existing = this.memoryHits.get(key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + this.windowMs;
      this.memoryHits.set(key, { count: 1, resetAt });
      return { totalHits: 1, resetTime: new Date(resetAt) };
    }
    existing.count += 1;
    return { totalHits: existing.count, resetTime: new Date(existing.resetAt) };
  }

  async decrement(key: string): Promise<void> {
    if (this.isRedisConnected && this.redis) {
      try {
        await this.redis.decr(`ratelimit:${key}`);
        return;
      } catch {
        // Fall through to in-memory on any Redis error.
      }
    }
    const existing = this.memoryHits.get(key);
    if (existing && existing.count > 0) existing.count -= 1;
  }

  async resetKey(key: string): Promise<void> {
    if (this.isRedisConnected && this.redis) {
      try {
        await this.redis.del(`ratelimit:${key}`);
        return;
      } catch {
        // Fall through to in-memory on any Redis error.
      }
    }
    this.memoryHits.delete(key);
  }
}

export const rateLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  store: new HybridRateLimitStore(config.rateLimit.windowMs),
  handler: (req, res) => {
    return ApiResponse.failure(
      res,
      "Too many requests from this IP, please try again later.",
      [],
      429
    );
  },
});

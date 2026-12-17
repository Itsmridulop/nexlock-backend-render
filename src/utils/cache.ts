import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6380";

export class CacheService {
  private static instance: CacheService;
  private redis: Redis | null = null;
  private isRedisConnected = false;
  private memoryCache: Map<string, { value: any; expiresAt: number }> = new Map();

  private constructor() {
    console.log(`[CacheService] Initializing Redis connection to ${REDIS_URL}...`);
    try {
      this.redis = new Redis(REDIS_URL, {
        maxRetriesPerRequest: 3,
        connectTimeout: 2000,
        retryStrategy: (times) => {
          if (times > 2) {
            // Stop retrying to connect and trigger in-memory fallback
            return null;
          }
          return Math.min(times * 100, 1000);
        },
      });

      this.redis.on("connect", () => {
        console.log("[CacheService] Connected to Redis successfully.");
        this.isRedisConnected = true;
      });

      this.redis.on("error", (err) => {
        if (this.isRedisConnected) {
          console.warn("[CacheService] Redis disconnected. Falling back to in-memory cache.");
        }
        this.isRedisConnected = false;
      });
    } catch (err) {
      console.warn("[CacheService] Failed to initialize Redis connection. Using in-memory fallback.", err);
    }
  }

  public static getInstance(): CacheService {
    if (!CacheService.instance) {
      CacheService.instance = new CacheService();
    }
    return CacheService.instance;
  }

  /**
   * Retrieves a value from the cache.
   */
  public async get<T>(key: string): Promise<T | null> {
    if (this.isRedisConnected && this.redis) {
      try {
        const val = await this.redis.get(key);
        if (val) {
          return JSON.parse(val) as T;
        }
      } catch (err) {
        console.error(`[CacheService] Redis GET error for key ${key}:`, err);
      }
    }

    // Memory Cache Fallback
    const cached = this.memoryCache.get(key);
    if (cached) {
      if (Date.now() < cached.expiresAt) {
        return cached.value as T;
      }
      // Clean up expired key
      this.memoryCache.delete(key);
    }
    return null;
  }

  /**
   * Sets a value in the cache with an optional TTL (Time To Live) in seconds.
   */
  public async set(key: string, value: any, ttlSeconds = 300): Promise<void> {
    const stringified = JSON.stringify(value);

    if (this.isRedisConnected && this.redis) {
      try {
        await this.redis.set(key, stringified, "EX", ttlSeconds);
        return;
      } catch (err) {
        console.error(`[CacheService] Redis SET error for key ${key}:`, err);
      }
    }

    // Memory Cache Fallback
    this.memoryCache.set(key, {
      value,
      expiresAt: Date.now() + (ttlSeconds * 1000),
    });
  }

  /**
   * Deletes a key from the cache.
   */
  public async del(key: string): Promise<void> {
    if (this.isRedisConnected && this.redis) {
      try {
        await this.redis.del(key);
        return;
      } catch (err) {
        console.error(`[CacheService] Redis DEL error for key ${key}:`, err);
      }
    }

    this.memoryCache.delete(key);
  }

  /**
   * Invalidates all keys matching a specific pattern.
   */
  public async invalidatePattern(pattern: string): Promise<void> {
    console.log(`[CacheService] Invalidating keys matching pattern: ${pattern}`);
    if (this.isRedisConnected && this.redis) {
      try {
        const keys = await this.redis.keys(pattern);
        if (keys.length > 0) {
          await this.redis.del(...keys);
        }
        return;
      } catch (err) {
        console.error(`[CacheService] Redis keys/del error for pattern ${pattern}:`, err);
      }
    }

    // Memory Invalidation Fallback
    const regexPattern = new RegExp("^" + pattern.replace(/\*/g, ".*") + "$");
    for (const key of this.memoryCache.keys()) {
      if (regexPattern.test(key)) {
        this.memoryCache.delete(key);
      }
    }
  }

  /**
   * Wraps a function with caching logic.
   * If the cache is cold, it awaits execution.
   * If background refresh is enabled and cache is near expiry, it triggers async execution.
   */
  public async wrap<T>(
    key: string,
    fn: () => Promise<T>,
    ttlSeconds = 300,
    backgroundRefresh = true
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) {
      // Trigger background refresh if backgroundRefresh is active
      if (backgroundRefresh) {
        // Asynchronously update in background to keep cache hot
        this.refreshInBackground(key, fn, ttlSeconds);
      }
      return cached;
    }

    // Cold cache: fetch and store synchronously
    const freshData = await fn();
    await this.set(key, freshData, ttlSeconds);
    return freshData;
  }

  private async refreshInBackground<T>(key: string, fn: () => Promise<T>, ttlSeconds: number): Promise<void> {
    // Fire and forget
    fn()
      .then((freshData) => this.set(key, freshData, ttlSeconds))
      .catch((err) => console.error(`[CacheService] Background refresh failed for key ${key}:`, err));
  }
}

export const cacheService = CacheService.getInstance();

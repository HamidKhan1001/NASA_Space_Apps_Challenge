import { createHash } from 'node:crypto';

const DEFAULT_LIMIT = 8;
const DEFAULT_WINDOW_MS = 60_000;

function fingerprint(identifier) {
  return createHash('sha256').update(String(identifier || 'unknown')).digest('hex').slice(0, 16);
}

export function createRateLimiter({
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  now = () => Date.now(),
  log = () => {}
} = {}) {
  const buckets = new Map();

  return {
    check(identifier) {
      const key = String(identifier || 'unknown');
      const time = now();
      const resetAt = time + windowMs;
      let bucket = buckets.get(key);
      if (!bucket || time >= bucket.resetAt) bucket = { count: 0, resetAt };

      if (bucket.count >= limit) {
        const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - time) / 1000));
        log({ event: 'ai_rate_limited', clientFingerprint: fingerprint(key), retryAfter });
        return { allowed: false, retryAfter, remaining: 0 };
      }

      bucket.count += 1;
      buckets.set(key, bucket);
      if (buckets.size > 1000) {
        for (const [entryKey, entry] of buckets) {
          if (time >= entry.resetAt) buckets.delete(entryKey);
        }
      }
      return { allowed: true, retryAfter: 0, remaining: Math.max(0, limit - bucket.count) };
    }
  };
}

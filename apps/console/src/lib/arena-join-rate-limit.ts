import { createHash } from "node:crypto";

/**
 * #718: the anonymous join's rate limit.
 *
 * The public write path accepts a handle from a visitor with no account, so the only abuse control that does not
 * create a personal record is a source bucket. The bucket key is a SHA-256 of the forwarding header, held in memory
 * for the lifetime of the process and never written to the database: the join row still carries only a handle, a
 * UTC day, points, a nonce and the server's signature.
 *
 * This is a speed bump, not a durable quota. A multi-instance deployment gets one limiter per instance, and a
 * restart clears it. That is honest for an opening-entry endpoint whose real duplicate gate is the database's
 * `unique (player, day)` / `unique (player, nonce)` constraints, not this counter.
 */
export const JOIN_RATE_LIMIT = {
  /** Five opening attempts per source per minute. */
  limit: 5,
  windowMs: 60_000,
} as const;

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** A stable, non-reversible bucket key. No address is stored or returned. */
export function joinRateLimitKey(request: Request): string {
  const forwarded = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0];
  const source = forwarded?.trim() || "anonymous";
  return createHash("sha256").update(source).digest("hex");
}

export type JoinRateLimitResult =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number };

export function takeJoinToken(key: string, now: number = Date.now()): JoinRateLimitResult {
  const bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + JOIN_RATE_LIMIT.windowMs });
    return { ok: true, remaining: JOIN_RATE_LIMIT.limit - 1 };
  }
  if (bucket.count >= JOIN_RATE_LIMIT.limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true, remaining: JOIN_RATE_LIMIT.limit - bucket.count };
}

/** Tests and a process restart need a clean limiter. It is deliberately not exported to request handlers. */
export function resetJoinRateLimit(): void {
  buckets.clear();
}

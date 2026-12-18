/**
 * The deny list as JSON (#1161), served free and unauthenticated at `GET /v1/deny-list`.
 *
 * There is one source: `apps/console/src/lib/deny-list.generated.json`, written by
 * `scripts/gen-lists-manifest.mjs` from the same shipped preflight files that produce the
 * public `/lists` page. The generator asserts the endpoint rows and the page's coverage
 * counts agree at build time, so this module never keeps a second, hand-curated list.
 *
 * The rate limit is deliberately generous and honest about its scope: an in-memory counter
 * per caller IP per Worker instance. A stranger can fetch the list daily without a key;
 * an isolate restart or a second instance resets the counter, and the response says so
 * rather than pretending this is a durable global quota.
 */
import generated from "../../console/src/lib/deny-list.generated.json";

export const DENY_LIST_RATE_LIMIT = {
  limit: 120,
  windowSeconds: 60,
  scope: "per caller IP, in-memory per Worker instance",
  note: "No key required. The counter is per Worker instance (not global) and resets with the isolate; the response headers carry the current limit and reset time.",
} as const;

export interface DenyListEntry {
  address: string;
  list: string;
  source: string | null;
  retrievedAt: string | null;
  lastChangedAt: string | null;
}

export interface DenyListDocument {
  entries: DenyListEntry[];
  generatedAt: string;
}

const DOCUMENT = generated as unknown as DenyListDocument;

export interface DenyListResponse extends DenyListDocument {
  rateLimit: typeof DENY_LIST_RATE_LIMIT;
}

/** The pinned document, with the same entries the page counts. */
export function denyListPayload(): DenyListResponse {
  return {
    entries: DOCUMENT.entries,
    generatedAt: DOCUMENT.generatedAt,
    rateLimit: DENY_LIST_RATE_LIMIT,
  };
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** A stable caller bucket key; the IP itself is held in memory only, never stored or returned. */
function callerKey(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

export type DenyListLimitResult =
  | { ok: true; limit: number; remaining: number; resetAt: number }
  | { ok: false; limit: number; remaining: 0; resetAt: number; retryAfterSeconds: number };

export function consumeDenyListCall(request: Request, now: number = Date.now()): DenyListLimitResult {
  const key = callerKey(request);
  const windowMs = DENY_LIST_RATE_LIMIT.windowSeconds * 1000;
  const bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return { ok: true, limit: DENY_LIST_RATE_LIMIT.limit, remaining: DENY_LIST_RATE_LIMIT.limit - 1, resetAt };
  }
  if (bucket.count >= DENY_LIST_RATE_LIMIT.limit) {
    return {
      ok: false,
      limit: DENY_LIST_RATE_LIMIT.limit,
      remaining: 0,
      resetAt: bucket.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  bucket.count += 1;
  return {
    ok: true,
    limit: DENY_LIST_RATE_LIMIT.limit,
    remaining: DENY_LIST_RATE_LIMIT.limit - bucket.count,
    resetAt: bucket.resetAt,
  };
}

/** Tests and a process restart need a clean limiter. Deliberately not called by the route. */
export function resetDenyListRateLimit(): void {
  buckets.clear();
}

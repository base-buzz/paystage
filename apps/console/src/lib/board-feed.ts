/**
 * 402board's keyed data feed (#1637).
 *
 * The board's public JSON is not a paywall: `/directory.json`, `/lists` (JSON) and the change
 * feed answer with no key inside a stated anonymous rate limit, and the rendered `/directory` and
 * `/lists` pages do not depend on a key at all. Sending `Authorization: Bearer psk_…` (the #1631
 * account key) raises the per-window limit and records one `developer_usage` row per keyed call,
 * attributed to the account and the key prefix.
 *
 * One contract, four pieces:
 *  - a higher keyed rate than anonymous (120/min per IP vs 1,200/min per account, in-memory per
 *    Worker instance, same honest scope as the deny-list limiter and the same anonymous ceiling);
 *  - a strong `ETag` on every JSON response and `If-None-Match` returning `304 Not Modified`;
 *  - a change feed at `/api/board/changes` with a cursor over the two resource ETags, so a poller
 *    receives only the resources whose ETag changed since its cursor;
 *  - per-key usage rows (`account_id`, `key_prefix`, `path`, `method`, `status`, `decision`,
 *    `occurred_at`; no IP, user agent or email) in the #1631 `developer_usage` table.
 *
 * The rate counters are per Worker instance, not global, and every response says so in its
 * headers and body — a reset with the isolate is not hidden behind a global-looking quota.
 */
import { DIRECTORY, directoryPayload } from "@/lib/directory";
import { LISTS } from "@/lib/lists.generated";
import { LISTS_API_SCHEMA, listsPayload } from "@/lib/lists-api";
import { bearerAppKeyFromHeader, hashAppKey } from "@/lib/developer-program";

export const BOARD_FEED_ANONYMOUS_RATE = {
  limit: 120,
  windowSeconds: 60,
  scope: "per caller IP, in-memory per Worker instance",
} as const;

export const BOARD_FEED_KEYED_RATE = {
  limit: 1200,
  windowSeconds: 60,
  scope: "per key account, in-memory per Worker instance",
} as const;

export const BOARD_CHANGES_SCHEMA = "x402-board-changes/v1";
export const BOARD_USAGE_SCHEMA = "x402-board-usage/v1";

export type BoardFeedTier = "anonymous" | "keyed";
export type BoardFeedResource = "directory" | "lists";
export type BoardFeedStoreFailure = "not_configured" | "no_service_key" | "unreachable" | "forbidden";

export interface BoardFeedAccount {
  id: string;
  owner_address: string | null;
  property: string;
  name: string;
  key_prefix: string;
  revoked_at: string | null;
}

export interface BoardFeedUsageRecord {
  account_id: string;
  key_prefix: string;
  path: string;
  method: string;
  status: number;
  decision: string;
  occurred_at: string;
}

export type BoardFeedFindAccountResult =
  | { ok: true; account: BoardFeedAccount | null }
  | { ok: false; reason: BoardFeedStoreFailure };

export type BoardFeedUsageResult =
  | { ok: true; rows: BoardFeedUsageRecord[] }
  | { ok: false; reason: BoardFeedStoreFailure };

export interface BoardFeedDeps {
  findAccountByKeyHash: (keyHash: string) => Promise<BoardFeedFindAccountResult>;
  recordUsage?: (record: BoardFeedUsageRecord) => Promise<void>;
  listUsage?: (accountId: string) => Promise<BoardFeedUsageResult>;
  now?: () => number;
}

export type BoardFeedAuth =
  | { ok: true; tier: "anonymous"; bucket: string }
  | { ok: true; tier: "keyed"; account: BoardFeedAccount; bucket: string }
  | { ok: false; status: 401 | 503; error: string; detail: string };

export type RateResult =
  | { ok: true; limit: number; remaining: number; resetAt: number; windowSeconds: number; scope: string }
  | {
      ok: false;
      limit: number;
      remaining: 0;
      resetAt: number;
      windowSeconds: number;
      scope: string;
      retryAfterSeconds: number;
    };

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** Tests and a process restart need a clean limiter. Deliberately not called by the routes. */
export function resetBoardFeedRateLimit(): void {
  buckets.clear();
}

/** A stable caller bucket key; the IP itself is held in memory only, never stored or returned. */
function callerKey(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

export function consumeBoardFeedRate(
  bucket: string,
  tier: BoardFeedTier,
  now: number = Date.now(),
): RateResult {
  const config = tier === "keyed" ? BOARD_FEED_KEYED_RATE : BOARD_FEED_ANONYMOUS_RATE;
  const key = `${tier}:${bucket}`;
  const windowMs = config.windowSeconds * 1000;
  const existing = buckets.get(key);
  if (!existing || now >= existing.resetAt) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return {
      ok: true,
      limit: config.limit,
      remaining: config.limit - 1,
      resetAt,
      windowSeconds: config.windowSeconds,
      scope: config.scope,
    };
  }
  if (existing.count >= config.limit) {
    return {
      ok: false,
      limit: config.limit,
      remaining: 0,
      resetAt: existing.resetAt,
      windowSeconds: config.windowSeconds,
      scope: config.scope,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return {
    ok: true,
    limit: config.limit,
    remaining: config.limit - existing.count,
    resetAt: existing.resetAt,
    windowSeconds: config.windowSeconds,
    scope: config.scope,
  };
}

export function boardFeedRateHeaders(result: RateResult, tier: BoardFeedTier): Record<string, string> {
  const reset = String(Math.ceil(result.resetAt / 1000));
  return {
    "ratelimit-policy": `${result.limit};w=${result.windowSeconds}`,
    "ratelimit-limit": String(result.limit),
    "ratelimit-remaining": String(result.remaining),
    "ratelimit-reset": reset,
    "x-ratelimit-limit": String(result.limit),
    "x-ratelimit-window": String(result.windowSeconds),
    "x-ratelimit-remaining": String(result.remaining),
    "x-ratelimit-reset": reset,
    "x-board-feed-tier": tier,
    "x-board-feed-limit": String(result.limit),
    "x-board-feed-window": String(result.windowSeconds),
    "x-board-feed-scope": result.scope,
  };
}

export const BOARD_FEED_CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "Authorization, If-None-Match",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-expose-headers":
    "ETag, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, RateLimit-Policy, " +
    "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Window, X-RateLimit-Reset, " +
    "X-Board-Feed-Tier, X-Board-Feed-Limit, X-Board-Feed-Window, X-Board-Feed-Scope, X-Board-Feed-Resource",
};

function hex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(digest));
}

export function etagForHash(hash: string): string {
  return `"sha256-${hash}"`;
}

export async function etagForBody(body: string): Promise<string> {
  return etagForHash(await sha256Hex(body));
}

/** The first 12 hex characters of an `"sha256-…"` ETag, used in the change-feed cursor. */
export function etagShort(etag: string): string {
  return etag
    .trim()
    .replace(/^W\//, "")
    .replace(/^"/, "")
    .replace(/^sha256-/, "")
    .replace(/"$/, "")
    .slice(0, 12);
}

function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//, "");
}

/** `If-None-Match` matching: strong/weak comparison, comma lists and `*`; a stale tag is simply a miss. */
export function ifNoneMatchMatches(header: string | null | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const target = normalizeEtag(etag);
  return header.split(",").some((part) => normalizeEtag(part) === target);
}

export async function resolveBoardFeedAuth(request: Request, deps: BoardFeedDeps): Promise<BoardFeedAuth> {
  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "absent") {
    return { ok: true, tier: "anonymous", bucket: `ip:${callerKey(request)}` };
  }
  if (bearer.state === "malformed") {
    return {
      ok: false,
      status: 401,
      error: "invalid_api_key",
      detail: "Authorization must be `Bearer psk_` followed by 48 hex characters.",
    };
  }

  let found: BoardFeedFindAccountResult;
  try {
    found = await deps.findAccountByKeyHash(await hashAppKey(bearer.key));
  } catch (error) {
    console.log(
      JSON.stringify({
        level: "warn",
        msg: "board_feed_key_lookup_failed",
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
    return {
      ok: false,
      status: 503,
      error: "api_key_store_unavailable",
      detail: "API key storage could not be read; the request was not authenticated.",
    };
  }
  if (!found.ok) {
    return {
      ok: false,
      status: 503,
      error: "api_key_store_unavailable",
      detail: `API key storage is not available (${found.reason}); the request was not authenticated.`,
    };
  }
  if (!found.account) {
    return { ok: false, status: 401, error: "invalid_api_key", detail: "No account matches that API key." };
  }
  if (found.account.revoked_at) {
    return { ok: false, status: 401, error: "revoked_api_key", detail: "That API key has been revoked." };
  }
  return { ok: true, tier: "keyed", account: found.account, bucket: `acct:${found.account.id}` };
}

function decisionForStatus(status: number): string {
  if (status === 429) return "rate_limited";
  if (status === 304) return "not_modified";
  if (status >= 400) return "error";
  return "keyed";
}

async function recordUsage(
  deps: BoardFeedDeps,
  auth: BoardFeedAuth & { ok: true },
  request: Request,
  status: number,
  now: number,
): Promise<void> {
  if (auth.tier !== "keyed" || !deps.recordUsage) return;
  let path = "/";
  try {
    path = new URL(request.url).pathname;
  } catch {
    path = "/";
  }
  try {
    await deps.recordUsage({
      account_id: auth.account.id,
      key_prefix: auth.account.key_prefix,
      path,
      method: request.method,
      status,
      decision: decisionForStatus(status),
      occurred_at: new Date(now).toISOString(),
    });
  } catch (error) {
    console.log(
      JSON.stringify({
        level: "warn",
        msg: "board_feed_usage_write_failed",
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

function errorResponse(
  status: number,
  error: string,
  detail: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ error, detail }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...BOARD_FEED_CORS,
      ...headers,
    },
  });
}

function rateLimitedResponse(result: RateResult, tier: BoardFeedTier): Response {
  const limit = result.limit;
  const windowSeconds = result.windowSeconds;
  const retryAfterSeconds = result.ok ? windowSeconds : result.retryAfterSeconds;
  return new Response(
    JSON.stringify({
      error: "rate_limited",
      detail: `The ${tier} data-feed limit allows ${limit} requests per ${windowSeconds} seconds (${result.scope}). Retry after ${retryAfterSeconds} seconds; an API key raises the limit.`,
      limit,
      windowSeconds,
      retryAfterSeconds,
      scope: result.scope,
      tier,
      hint: "Send `Authorization: Bearer psk_…` for the keyed feed limit. The public JSON still answers without a key at the anonymous limit.",
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": String(retryAfterSeconds),
        ...BOARD_FEED_CORS,
        ...boardFeedRateHeaders(result, tier),
      },
    },
  );
}

function feedHeaders(
  auth: BoardFeedAuth & { ok: true },
  result: RateResult,
  resource: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const keyed = auth.tier === "keyed";
  return {
    "content-type": "application/json; charset=utf-8",
    "cache-control": keyed
      ? "private, max-age=0, must-revalidate"
      : "public, max-age=60, s-maxage=60, must-revalidate",
    vary: "Accept, Authorization",
    "access-control-allow-origin": "*",
    "x-board-feed-resource": resource,
    "x-board-feed-policy": "public stays free at the anonymous rate; a key raises the limit and rows usage per key",
    ...boardFeedRateHeaders(result, auth.tier),
    ...(keyed ? { "x-paystage-key-prefix": auth.account.key_prefix } : {}),
    ...extra,
  };
}

async function conditionalJson(
  request: Request,
  body: string,
  auth: BoardFeedAuth & { ok: true },
  rate: RateResult,
  deps: BoardFeedDeps,
  now: number,
  resource: string,
  etag: string,
): Promise<Response> {
  const headers = feedHeaders(auth, rate, resource, { etag });
  if (ifNoneMatchMatches(request.headers.get("if-none-match"), etag)) {
    await recordUsage(deps, auth, request, 304, now);
    return new Response(null, { status: 304, headers });
  }
  if (request.method === "HEAD") {
    await recordUsage(deps, auth, request, 200, now);
    return new Response(null, { status: 200, headers });
  }
  await recordUsage(deps, auth, request, 200, now);
  return new Response(body, { status: 200, headers });
}

async function authorizeAndLimit(
  request: Request,
  deps: BoardFeedDeps,
  now: number,
): Promise<
  | { ok: true; auth: BoardFeedAuth & { ok: true }; rate: RateResult & { ok: true } }
  | { ok: false; response: Response }
> {
  const auth = await resolveBoardFeedAuth(request, deps);
  if (!auth.ok) return { ok: false, response: errorResponse(auth.status, auth.error, auth.detail) };
  const rate = consumeBoardFeedRate(auth.bucket, auth.tier, now);
  if (!rate.ok) {
    await recordUsage(deps, auth, request, 429, now);
    return { ok: false, response: rateLimitedResponse(rate, auth.tier) };
  }
  return { ok: true, auth, rate };
}

export interface BoardFeedOptions {
  resource: BoardFeedResource;
  payload: unknown;
}

/** Serve `/directory.json` or `/lists.json` (`/lists` with JSON negotiation) on the public/keyed rate. */
export async function handleBoardFeed(
  request: Request,
  options: BoardFeedOptions,
  deps: BoardFeedDeps,
): Promise<Response> {
  const now = deps.now?.() ?? Date.now();
  const gate = await authorizeAndLimit(request, deps, now);
  if (!gate.ok) return gate.response;
  const body = JSON.stringify(options.payload, null, 2);
  const etag = await etagForBody(body);
  return conditionalJson(request, body, gate.auth, gate.rate, deps, now, options.resource, etag);
}

export interface BoardFeedResourceSummary {
  id: BoardFeedResource;
  path: string;
  schema: string;
  etag: string;
  updatedAt: string | null;
  [key: string]: unknown;
}

export interface BoardFeedSummaries {
  directory: BoardFeedResourceSummary;
  lists: BoardFeedResourceSummary;
}

/** The two resource summaries, each ETagged from the exact body its own route serves. */
export async function currentBoardFeedSummaries(): Promise<BoardFeedSummaries> {
  const directoryBody = JSON.stringify(directoryPayload(), null, 2);
  const listsPayloadDoc = listsPayload();
  const listsBody = JSON.stringify(listsPayloadDoc, null, 2);
  const [directoryHash, listsHash] = await Promise.all([sha256Hex(directoryBody), sha256Hex(listsBody)]);
  return {
    directory: {
      id: "directory",
      path: "/directory.json",
      schema: DIRECTORY.schema,
      etag: etagForHash(directoryHash),
      updatedAt: DIRECTORY.generatedAt ?? DIRECTORY.verifiedOn ?? null,
      rows: DIRECTORY.rows.length,
      hosts: DIRECTORY.counts.hosts,
    },
    lists: {
      id: "lists",
      path: "/lists",
      schema: LISTS_API_SCHEMA,
      etag: etagForHash(listsHash),
      updatedAt: LISTS.generatedAt ?? null,
      addresses: listsPayloadDoc.addresses.length,
      lists: listsPayloadDoc.lists.length,
    },
  };
}

export interface BoardChangesInput {
  directory: BoardFeedResourceSummary;
  lists: BoardFeedResourceSummary;
  since?: string | null;
  generatedAt?: string | null;
}

export interface BoardChangesDocument {
  schema: typeof BOARD_CHANGES_SCHEMA;
  generatedAt: string | null;
  cursor: string;
  since?: string | null;
  sinceValid?: boolean;
  changed?: boolean;
  resources: Array<BoardFeedResourceSummary & { changed?: boolean }>;
  note: string;
}

export function boardFeedCursor(directoryEtag: string, listsEtag: string): string {
  return `v1.${etagShort(directoryEtag)}.${etagShort(listsEtag)}`;
}

export function parseBoardFeedCursor(
  cursor: string | null | undefined,
): { directory: string; lists: string } | null {
  if (!cursor) return null;
  const match = /^v1\.([0-9a-f]{12})\.([0-9a-f]{12})$/.exec(cursor.trim());
  return match ? { directory: match[1]!, lists: match[2]! } : null;
}

function latestIso(values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const value of values) {
    if (typeof value !== "string" || value.length === 0) continue;
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) continue;
    if (ms > bestMs) {
      bestMs = ms;
      best = value;
    }
  }
  return best;
}

/**
 * Build the change feed. Without `since` it describes both resources and their current cursor;
 * with `since` it returns only the resources whose ETag differs from that cursor. An unknown or
 * malformed cursor returns both resources with `sinceValid: false` rather than an empty answer
 * that would hide a change.
 */
export function buildBoardChangesDoc(input: BoardChangesInput): BoardChangesDocument {
  const cursor = boardFeedCursor(input.directory.etag, input.lists.etag);
  const generatedAt =
    input.generatedAt ?? latestIso([input.directory.updatedAt, input.lists.updatedAt]);
  const note =
    "Pass `since=<cursor>` to receive only the resources whose ETag changed. An unknown cursor returns both resources with sinceValid=false. The public directory and lists JSON stay readable without a key.";
  const since = input.since ?? null;
  if (since === null || since === "") {
    return {
      schema: BOARD_CHANGES_SCHEMA,
      generatedAt,
      cursor,
      resources: [input.directory, input.lists],
      note,
    };
  }
  const parsed = parseBoardFeedCursor(since);
  const current = {
    directory: etagShort(input.directory.etag),
    lists: etagShort(input.lists.etag),
  };
  const resources: Array<BoardFeedResourceSummary & { changed: true }> = [];
  if (!parsed || parsed.directory !== current.directory) {
    resources.push({ ...input.directory, changed: true });
  }
  if (!parsed || parsed.lists !== current.lists) {
    resources.push({ ...input.lists, changed: true });
  }
  return {
    schema: BOARD_CHANGES_SCHEMA,
    generatedAt,
    cursor,
    since,
    sinceValid: parsed !== null,
    changed: resources.length > 0,
    resources,
    note,
  };
}

/** Serve `/api/board/changes` with the same key/rate/ETag contract as the JSON feeds. */
export async function handleBoardChanges(request: Request, deps: BoardFeedDeps): Promise<Response> {
  const now = deps.now?.() ?? Date.now();
  const gate = await authorizeAndLimit(request, deps, now);
  if (!gate.ok) return gate.response;
  let since: string | null = null;
  try {
    since = new URL(request.url).searchParams.get("since");
  } catch {
    since = null;
  }
  const summaries = await currentBoardFeedSummaries();
  const doc = buildBoardChangesDoc({ ...summaries, since });
  const body = JSON.stringify(doc, null, 2);
  const etag = await etagForBody(body);
  return conditionalJson(request, body, gate.auth, gate.rate, deps, now, "changes", etag);
}

/** Serve `/api/board/usage`: the account's per-key usage rows, key required. */
export async function handleBoardUsage(request: Request, deps: BoardFeedDeps): Promise<Response> {
  const now = deps.now?.() ?? Date.now();
  const auth = await resolveBoardFeedAuth(request, deps);
  if (!auth.ok) return errorResponse(auth.status, auth.error, auth.detail);
  if (auth.tier === "anonymous") {
    return errorResponse(
      401,
      "api_key_required",
      "Usage is recorded per key. Send `Authorization: Bearer psk_…` to read your account's rows.",
    );
  }
  const rate = consumeBoardFeedRate(auth.bucket, auth.tier, now);
  if (!rate.ok) {
    await recordUsage(deps, auth, request, 429, now);
    return rateLimitedResponse(rate, auth.tier);
  }
  if (!deps.listUsage) {
    await recordUsage(deps, auth, request, 503, now);
    return errorResponse(503, "usage_store_unavailable", "Usage storage is not wired on this deployment.");
  }
  let listed: BoardFeedUsageResult;
  try {
    listed = await deps.listUsage(auth.account.id);
  } catch (error) {
    console.log(
      JSON.stringify({
        level: "warn",
        msg: "board_feed_usage_read_failed",
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
    listed = { ok: false, reason: "unreachable" };
  }
  if (!listed.ok) {
    await recordUsage(deps, auth, request, 503, now);
    return errorResponse(503, "usage_store_unavailable", `Usage storage is unavailable (${listed.reason}).`);
  }
  // Read the ledger before recording this call so the response is the rows that existed at request start.
  await recordUsage(deps, auth, request, 200, now);
  const rows = listed.rows;
  const body = JSON.stringify(
    {
      schema: BOARD_USAGE_SCHEMA,
      account: {
        id: auth.account.id,
        key_prefix: auth.account.key_prefix,
        property: auth.account.property,
        claimed: Boolean(auth.account.owner_address),
      },
      rows,
      count: rows.length,
      note: "Rows are one per keyed call: account_id, key_prefix, path, method, status, decision, occurred_at. No IP, user agent or email is stored.",
    },
    null,
    2,
  );
  return new Response(body, {
    status: 200,
    headers: {
      ...feedHeaders(auth, rate, "usage"),
      "cache-control": "private, no-store",
    },
  });
}

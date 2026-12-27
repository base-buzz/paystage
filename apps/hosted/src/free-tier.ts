/**
 * Free tier: a stranger's agent can get a real verdict without paying and without signing
 * up, because an agent cannot complete an OAuth flow or a card form. Every competitor with
 * a hosted endpoint will serve those callers first; this is how we do not lose them at step
 * one. Owner-approved 2026-11-12.
 *
 * Limit: 1000 evaluations a day, counted per isolate rather than per IP. The key includes the caller, but the counter lives in isolate memory, so the effective ceiling is
 * 1000 × (number of warm isolates) — generous by design, and deliberately described that way everywhere: this comment, the site, the README and `/v1/public/status` all say
 * per-instance now, because "per IP per day" was the sentence in three of those four for two days after the code stopped working that way. A precise global counter
 * needs a Durable Object or KV, and at current volume the over-allowance costs nothing while
 * a wrong hard stop would lose the exact caller we are trying to win.
 *
 * Free calls are labelled `free-tier` in telemetry, never as paid customers.
 */

import type { MiddlewareHandler } from "hono";
import { API_KEY_ACCOUNT_VAR, type ApiKeyAccount } from "./api-keys.js";
import { provenanceFromHeaders, provenanceKeyFrom, recordEvent, sourceFromHeaders } from "./telemetry.js";

const DAY_MS = 86_400_000;
const FREE_PATHS = new Set([
  "/v1/evaluate_mcp_payment",
  "/v1/evaluate_payment",
  "/v1/evaluate_trade",
]);

/**
 * The data product's free tier: **100 calls/day**, so a developer can inspect the record shape
 * before acquiring USDC. It mirrors the evaluation tier's per-isolate, per-caller-IP counter
 * rather than introducing a second mechanism; the scope prefix keeps the two allowances from
 * sharing one bucket with two different limits.
 */
export const NZ_ENTITY_FREE_PATH = "/v1/nz/entity";
/**
 * intel402's free preview (#intel402-free, operator 2026-12-03): **20 calls/day per IP**, one switch, and the price comes back by flipping it.
 *
 * Switched off for the certificate routes by #1731 (2026-12-20): `INTEL402_FREE_MODE = "0"` in
 * `apps/hosted/wrangler.toml`, so an unpaid certificate call gets the 402. The free door is the keyed
 * `POST /v1/intel402/ask`. The counter and switch stay for a clean reversal; the site guard fails if
 * the switch is on while the pricing page says there is no free tier.
 *
 * The cap was deliberately small: "free for now" without a per-IP ceiling is a way to have the
 * catalogue and the RPC scraped by one client overnight.
 */
export const INTEL402_FREE_PATHS = ["/v1/intel402/seller", "/v1/intel402/category", "/v1/intel402/cost", "/v1/intel402/wallet"];
export const INTEL402_FREE_DAILY_LIMIT = 20;
export const NZ_ENTITY_FREE_DAILY_LIMIT = 100;

/**
 * The property underwriting product's free allowance: **25 calls/day**, so a developer can read one
 * real cross-county answer before acquiring USDC. Its own bucket, like the NZ entity allowance: two
 * products with different limits must not drain each other.
 */
export const PROPERTY_FREE_PATH = "/v1/property/underwrite";
export const PROPERTY_FREE_DAILY_LIMIT = 25;

type Bucket = { day: number; used: number };

/** The account fields the free tier needs to count an allowance. */
type CallerAccount = Pick<ApiKeyAccount, "id" | "owner_address">;

/** Per-isolate counters. Keyed by client IP, or by account id when a key authenticates the call. */
const buckets = new Map<string, Bucket>();

export type FreeTierConfig = {
  enabled?: boolean;
  dailyLimit?: number;
};

export type FreeTierCall =
  | { allowed: true; counted: boolean; limit: number; remaining: number }
  | { allowed: false; reason: "exhausted" | "disabled"; limit: number };

/** The same caller key the evaluation free tier uses: client IP, never a user agent. */
function callerKey(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/**
 * Consume one call from a per-isolate allowance.
 *
 * Exported because the curated MCP surface (#442) sits behind the same free tier as the paid HTTP
 * evaluations. It reuses this counter and this limit rather than copying them: a second counter
 * would drift, and a second limit would be a second number to explain. A non-POST request (an MCP
 * GET stream) is allowed through without consuming a call.
 *
 * `scope` keeps the evaluation allowance and the data product's 100/day allowance in separate
 * buckets: two products with different limits must not drain each other.
 */
function usedToday(key: string, today: number): number {
  const bucket = buckets.get(key);
  return bucket && bucket.day === today ? bucket.used : 0;
}

function bump(key: string, today: number, used: number): void {
  buckets.set(key, { day: today, used: used + 1 });
}

/**
 * Consume one call from an allowance.
 *
 * A request carrying an API key counts against its **account** bucket (`scope:acct:<id>`), so
 * every key on the account shares one daily allowance. An unclaimed key (`owner_address` null)
 * is additionally floored by the caller-IP bucket: generating more keys from one IP must not
 * multiply the free tier. A claimed key skips the IP floor and counts only against its account.
 * A request with no key keeps the original per-IP counter untouched.
 */
function consumeAllowance(req: Request, limit: number, scope: string, account?: CallerAccount | null): FreeTierCall {
  const today = Math.floor(Date.now() / DAY_MS);
  if (account) {
    const accountKey = `${scope}:acct:${account.id}`;
    const accountUsed = usedToday(accountKey, today);
    if (accountUsed >= limit) return { allowed: false, reason: "exhausted", limit };

    if (account.owner_address === null || account.owner_address === undefined) {
      const ipKey = `${scope}:${callerKey(req)}`;
      const ipUsed = usedToday(ipKey, today);
      if (ipUsed >= limit) return { allowed: false, reason: "exhausted", limit };
      bump(accountKey, today, accountUsed);
      bump(ipKey, today, ipUsed);
      return {
        allowed: true,
        counted: true,
        limit,
        remaining: Math.min(limit - accountUsed - 1, limit - ipUsed - 1),
      };
    }

    bump(accountKey, today, accountUsed);
    return { allowed: true, counted: true, limit, remaining: limit - accountUsed - 1 };
  }

  const key = `${scope}:${callerKey(req)}`;
  const used = usedToday(key, today);
  if (used >= limit) return { allowed: false, reason: "exhausted", limit };
  bump(key, today, used);
  return { allowed: true, counted: true, limit, remaining: limit - used - 1 };
}

export function consumeFreeTierCall(req: Request, cfg: FreeTierConfig = {}, account?: CallerAccount | null): FreeTierCall {
  const limit = cfg.dailyLimit ?? 1000;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  if (req.method !== "POST") return { allowed: true, counted: false, limit, remaining: -1 };
  return consumeAllowance(req, limit, "eval", account);
}

/**
 * The data product's GET allowance. A GET takes a method check of its own because the evaluation
 * helper deliberately treats every non-POST request as uncounted.
 */
export function consumeNzEntityFreeCall(req: Request, cfg: FreeTierConfig = {}, account?: CallerAccount | null): FreeTierCall {
  const limit = cfg.dailyLimit ?? NZ_ENTITY_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "nz-entity", account);
}

/** The intel402 allowance. One bucket for all four routes: a caller who has spent the day's twenty does not get eighty. */
/** The property product's POST allowance. */
export function consumePropertyFreeCall(req: Request, cfg: FreeTierConfig = {}, account?: CallerAccount | null): FreeTierCall {
  const limit = cfg.dailyLimit ?? PROPERTY_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "property", account);
}

/** The intel402 allowance. One bucket for all three routes: a caller who has spent the day's twenty does not get sixty. */
export function consumeIntel402FreeCall(req: Request, cfg: FreeTierConfig = {}, account?: CallerAccount | null): FreeTierCall {
  const limit = cfg.dailyLimit ?? INTEL402_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "intel402", account);
}

/**
 * The x402 data ask allowance (#1638): **1,000 calls/day per key account per Worker instance**.
 * The endpoint is free and keyed; this is the gateway's cap against one key pulling the snapshot
 * through the natural-language surface, not a payment. A key past the cap answers 429 `free_cap`
 * with the reset; the paid intel402 routes above it are unchanged.
 */
export const X402_ASK_FREE_PATH = "/v1/intel402/ask";
export const X402_ASK_FREE_DAILY_LIMIT = 1000;

export function consumeX402AskFreeCall(req: Request, cfg: FreeTierConfig = {}, account?: CallerAccount | null): FreeTierCall {
  const limit = cfg.dailyLimit ?? X402_ASK_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "x402-ask", account);
}

/** Seconds until the per-instance daily allowance resets at 00:00 UTC. */
export function secondsUntilFreeTierReset(now = Date.now()): number {
  const nextDay = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  return Math.max(0, Math.ceil((nextDay - now) / 1000));
}

/** A body counts as a property query only when it names at least one lookup key. */
async function looksLikePropertyQuery(req: Request): Promise<boolean> {
  try {
    const body = (await req.clone().json()) as unknown;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
    const input = body as Record<string, unknown>;
    return ["address", "parcel_id", "parcelId", "apn", "pin", "owner"].some((key) => {
      const value = input[key];
      return typeof value === "string" && value.trim().length > 0;
    });
  } catch {
    return false;
  }
}

export function freeTierMiddleware(cfg: FreeTierConfig = {}): MiddlewareHandler {
  const enabled = cfg.enabled ?? true;
  const limit = cfg.dailyLimit ?? 1000;

  return async (c, next) => {
    const account = (c.get(API_KEY_ACCOUNT_VAR as never) ?? null) as CallerAccount | null;
    const isNzEntity = c.req.method === "GET" && c.req.path === NZ_ENTITY_FREE_PATH;
    const isProperty = c.req.method === "POST" && c.req.path === PROPERTY_FREE_PATH;
    if (!enabled || (!isNzEntity && !isProperty && (c.req.method !== "POST" || !FREE_PATHS.has(c.req.path)))) return next();

    // Test hook: `x-paystage-force-payment: 1` opts a caller that labels itself as our load out of the free tier,
    // so the settlement path can be exercised on demand. Without it, a funded wallet can never pay from an IP that
    // still has free calls left — which is how our first "paid" probe silently cost nothing and returned no
    // PAYMENT-RESPONSE. Scoped to the caller's own source header so a caller who does not claim our load cannot
    // skip paying, and recorded in telemetry like every other call.
    const forcePayment = c.req.header("x-paystage-force-payment") === "1";
    // Accept the new label and the old one for one release: the loadgen now sends `dev-loadgen`, an
    // older deployed copy still sends `synthetic`, and both name the same caller. // provenance-wording: stored-value
    const ours = sourceFromHeaders(c.req) === "dev-loadgen";
    if (forcePayment && ours) {
      c.header("x-paystage-free-tier", "forced-paid");
      return next();
    }

    // A caller that brings a payment signature is a paid call, not a free one.
    const hasPayment =
      c.req.header("payment-signature") ||
      c.req.header("x-payment") ||
      c.req.header("PAYMENT-SIGNATURE") ||
      c.req.header("X-PAYMENT");
    if (hasPayment) return next();

    /**
     * The data product's free tier. It counts only a request that reached the readiness step with
     * a record (the route's pre-payment middleware runs first), so a typo in `?id=` does not burn a
     * free call. Exhausted callers fall through to the x402 challenge rather than a hard block.
     */
    if (isNzEntity) {
      const call = consumeNzEntityFreeCall(c.req.raw, {
        enabled: true,
        dailyLimit: NZ_ENTITY_FREE_DAILY_LIMIT,
      }, account);
      if (!call.allowed) {
        c.header("x-paystage-free-tier", "exhausted");
        return next();
      }
      c.set("nzEntityFree", true);
      c.set("nzEntityFreeRemaining", call.remaining);
      c.header("x-paystage-free-tier", "free");
      c.header("x-paystage-free-remaining", String(call.remaining));
      await next();
      return;
    }

    /**
     * The property product's free allowance: 25 calls/day, counted only for a body with a real lookup
     * key. A bare probe or a malformed body reaches the x402 challenge instead of burning a call.
     */
    if (isProperty) {
      if (!(await looksLikePropertyQuery(c.req.raw))) {
        c.header("x-paystage-free-tier", "not-a-query");
        return next();
      }
      const call = consumePropertyFreeCall(
        c.req.raw,
        { enabled: true, dailyLimit: PROPERTY_FREE_DAILY_LIMIT },
        account,
      );
      if (!call.allowed) {
        c.header("x-paystage-free-tier", "exhausted");
        return next();
      }
      c.set("propertyFree", true);
      c.set("propertyFreeRemaining", call.remaining);
      c.header("x-paystage-free-tier", "free");
      c.header("x-paystage-free-remaining", String(call.remaining));
      await next();
      return;
    }

    // A request that is not an evaluation must not consume a free call, and must not answer 200/400
    // either — it should reach the payment challenge.
    //
    // x402scan's discovery spec lists this as a known failure: "Expected 402, got 400 from request
    // validation running before payment challenge". An indexer probes with an empty body, so a free
    // tier that answers first makes the endpoint look like it is not an x402 route at all, and it gets
    // skipped. The same logic protects real callers: a typo in the body should not burn a free call.
    if (c.req.path !== "/mcp") {
      let looksLikeEvaluation = false;
      try {
        const body = await c.req.raw.clone().json() as Record<string, unknown>;
        looksLikeEvaluation =
          typeof body === "object" &&
          body !== null &&
          ("payment_required" in body || "auths" in body || "payments" in body) &&
          "policy" in body;
      } catch {
        looksLikeEvaluation = false;
      }
      if (!looksLikeEvaluation) {
        c.header("x-paystage-free-tier", "not-an-evaluation");
        return next();
      }
    }

    const call = consumeFreeTierCall(c.req.raw, { enabled: true, dailyLimit: limit }, account);
    if (!call.allowed) {
      // Out of free calls: fall through to the paid path, which answers 402 with the
      // challenge. A caller that cannot pay gets a clear reason rather than a hard block.
      c.header("x-paystage-free-tier", "exhausted");
      return next();
    }

    c.set("paystageFree", true);
    c.header("x-paystage-free-tier", "free");
    c.header("x-paystage-free-remaining", String(call.remaining));

    await next();

    // Label it, do not hide it: a free call is a caller who did not pay. `source` records who caused
    // it (the caller's own label, or `unknown-agent`); `decision = "free"` keeps the funnel, because
    // price is not provenance. Wrapped because telemetry must never be able to fail a request — it did,
    // once, by reading a binding that is absent in tests.
    let waitUntil: ((p: Promise<unknown>) => void) | undefined;
    try {
      waitUntil = (p) => c.executionCtx?.waitUntil?.(p);
    } catch {
      waitUntil = undefined;
    }
    try {
      const callerProvenance = await provenanceFromHeaders(c.req, provenanceKeyFrom(c.env));
      recordEvent(
        (c.env ?? {}) as never,
        {
        source: sourceFromHeaders(c.req),
        tool: c.req.path.replace("/v1/", ""),
        decision: c.res.status >= 400 ? "error" : "free",
        reason_codes: [],
        network: c.env?.PAYSTAGE_NETWORK ?? null,
          request_id: c.req.header("x-paystage-request-id") ?? null,
          channel: c.get("channel") ?? null,
          caller_provenance: callerProvenance,
        } as never,
        waitUntil,
      );
    } catch (error) {
      console.log(JSON.stringify({ level: "warn", msg: "free_tier_telemetry_failed", detail: String(error) }));
    }
  };
}

/** Test seam: clear the counters between cases. */
export function resetFreeTierBuckets(): void {
  buckets.clear();
}

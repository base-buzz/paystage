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
 * The cap is the point of the exercise and it is deliberately small: "free for now" without a per-IP ceiling is a way to have the catalogue and the RPC
 * scraped by one client overnight. Twenty a day shows a buyer what the record looks like and does not fund their dataset.
 */
export const INTEL402_FREE_PATHS = ["/v1/intel402/seller", "/v1/intel402/category", "/v1/intel402/cost"];
export const INTEL402_FREE_DAILY_LIMIT = 20;
/**
 * The free self-assay (#1308): **10 probes per IP per day**, kept in its own bucket so probing your own
 * endpoint never spends the certificate preview's twenty calls (and vice versa). A probe is one
 * outbound request, so its ceiling is about protecting the target and the Worker, not about selling.
 */
export const INTEL402_ASSAY_DAILY_LIMIT = 10;
export const NZ_ENTITY_FREE_DAILY_LIMIT = 100;

type Bucket = { day: number; used: number };

/** Per-isolate counters. Keyed by client IP. */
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
function consumeAllowance(req: Request, limit: number, scope: string): FreeTierCall {
  const key = `${scope}:${callerKey(req)}`;
  const today = Math.floor(Date.now() / DAY_MS);
  const bucket = buckets.get(key);
  const used = bucket && bucket.day === today ? bucket.used : 0;

  if (used >= limit) return { allowed: false, reason: "exhausted", limit };

  buckets.set(key, { day: today, used: used + 1 });
  return { allowed: true, counted: true, limit, remaining: limit - used - 1 };
}

export function consumeFreeTierCall(req: Request, cfg: FreeTierConfig = {}): FreeTierCall {
  const limit = cfg.dailyLimit ?? 1000;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  if (req.method !== "POST") return { allowed: true, counted: false, limit, remaining: -1 };
  return consumeAllowance(req, limit, "eval");
}

/**
 * The data product's GET allowance. A GET takes a method check of its own because the evaluation
 * helper deliberately treats every non-POST request as uncounted.
 */
export function consumeNzEntityFreeCall(req: Request, cfg: FreeTierConfig = {}): FreeTierCall {
  const limit = cfg.dailyLimit ?? NZ_ENTITY_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "nz-entity");
}

/** The intel402 allowance. One bucket for all three routes: a caller who has spent the day's twenty does not get sixty. */
export function consumeIntel402FreeCall(req: Request, cfg: FreeTierConfig = {}): FreeTierCall {
  const limit = cfg.dailyLimit ?? INTEL402_FREE_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "intel402");
}

/** The free self-assay's allowance, separate from the three-route preview bucket. */
export function consumeIntel402AssayCall(req: Request, cfg: FreeTierConfig = {}): FreeTierCall {
  const limit = cfg.dailyLimit ?? INTEL402_ASSAY_DAILY_LIMIT;
  if (cfg.enabled === false) return { allowed: false, reason: "disabled", limit };
  return consumeAllowance(req, limit, "intel402-assay");
}

/** Seconds until the per-instance daily allowance resets at 00:00 UTC. */
export function secondsUntilFreeTierReset(now = Date.now()): number {
  const nextDay = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  return Math.max(0, Math.ceil((nextDay - now) / 1000));
}

export function freeTierMiddleware(cfg: FreeTierConfig = {}): MiddlewareHandler {
  const enabled = cfg.enabled ?? true;
  const limit = cfg.dailyLimit ?? 1000;

  return async (c, next) => {
    const isNzEntity = c.req.method === "GET" && c.req.path === NZ_ENTITY_FREE_PATH;
    if (!enabled || (!isNzEntity && (c.req.method !== "POST" || !FREE_PATHS.has(c.req.path)))) return next();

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
      });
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

    const call = consumeFreeTierCall(c.req.raw, { enabled: true, dailyLimit: limit });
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

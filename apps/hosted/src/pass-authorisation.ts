/**
 * The VouchGuard pass as an authorisation layer above x402 (#667).
 *
 * A pass carries the limits, not the money: per-purchase cap, a 24-hour cap, an
 * expiry and a revoke flag, plus the payees it may pay. This module answers one
 * question for the intel402 data routes — "may this pass authorise this call at
 * this price?" — before the x402 middleware would answer 402. It does not move
 * funds, hold a key, sign anything or change the settlement rail.
 *
 * The token is the pass row id. It is an opaque bearer token, not a signed
 * document: the row is the authority and this check is a store read. A
 * deployment with no pass store refuses every pass call by name rather than
 * treating an unknown pass as valid.
 */

import type { MiddlewareHandler } from "hono";
import approvedPayees from "../../../data/payees/intel402-approved.json";

/** One row of `vouchguard_passes`, reduced to what an authorisation needs. No owner, no email. */
export interface PassRecord {
  id: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  expiresAt: string;
  revokedAt: string | null;
  payees: string[];
  /** Atomic USDC spent by this pass in the current UTC day, from the pass ledger. Null when the
   *  ledger could not be read — the per-day cap is then not enforceable and the call is refused
   *  rather than allowed without a guard. */
  todayUsageAtomic: string | null;
}

export type PassLookup =
  | { ok: true; pass: PassRecord | null }
  | { ok: false; reason: "pass_store_unreachable" | "pass_store_invalid_response" };

export interface PassSource {
  lookup(id: string): Promise<PassLookup>;
}

/** The approved merchant, from the one allowlist the manifests also read. */
export const INTEL402_PASS_PAYEE = approvedPayees[0]?.payee ?? "api.paystage.xyz";

export const PASS_HEADER = "x-vouchguard-pass";

/** The three data routes and the price key each one uses. */
const INTEL402_PASS_ROUTES: Record<string, "seller" | "category" | "cost"> = {
  "/v1/intel402/seller": "seller",
  "/v1/intel402/category": "category",
  "/v1/intel402/cost": "cost",
};

export type Intel402PassPrices = Record<"seller" | "category" | "cost", string>;

/**
 * The 402 quote this pass attempt faced (#1904): amount, payee, resource and network.
 *
 * The pass layer runs above x402, so it never answers a 402 itself. Copying the quote it would
 * have seen is what lets the authorisation receipt or the refusal join to that offer. The cap
 * refuses an over-cap call; it never lowers the amount or offers a cheaper alternative.
 */
export interface PassCallQuote {
  amountAtomic: string;
  amountUsdc: string;
  payee: string;
  resource: string;
  network: string | null;
}

export interface PassAuthorisation {
  passId: string;
  capUsdc: string;
  amountUsdc: string;
  merchant: string;
  /** The 402 quote this call faced (#1904). */
  quote: PassCallQuote;
}

export interface PassRefusal {
  allowed: false;
  status: 403 | 503;
  error: string;
  reason: string;
  passId?: string;
  capUsdc?: string;
  amountUsdc?: string;
  merchant?: string;
  /** The 402 quote this attempt faced (#1904); absent only when the amount was unreadable. */
  quote?: PassCallQuote;
}

export type PassCallDecision = { allowed: true; authorisation: PassAuthorisation } | PassRefusal;

const DECIMAL_RE = /^\d+(\.\d{1,6})?$/;

/** Decimal USDC → atomic units (6 decimals). Null for anything the pass could not have meant. */
export function usdcToAtomic(value: string): bigint | null {
  const text = String(value).trim();
  if (!DECIMAL_RE.test(text)) return null;
  const [whole = "0", fraction = ""] = text.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

/** Atomic USDC → a decimal dollar string, e.g. 30000n → "0.03". */
export function atomicUsdcDecimal(atomic: string): string {
  if (!/^\d+$/.test(atomic)) return "?";
  const value = BigInt(atomic);
  const whole = value / 1_000_000n;
  const fraction = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** The same value with a leading `$`, for a sentence a person reads. */
export function atomicUsdcLabel(atomic: string): string {
  const decimal = atomicUsdcDecimal(atomic);
  return decimal === "?" ? "$?" : `$${decimal}`;
}

function normaliseMerchant(value: string): string {
  return value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

function payeeMatches(entry: string, merchant: string): boolean {
  return normaliseMerchant(entry) === normaliseMerchant(merchant);
}

/**
 * The cap check is a pure function so the refusal paths are tested without a
 * Worker, a store or a network. Order matters: the reason names the first rule
 * that failed, and a revoked pass is never reported as merely expired.
 */
export function evaluatePassCall(input: {
  lookup: PassLookup;
  passId: string;
  merchant: string;
  path: string;
  amountAtomic: string;
  now: Date;
  network?: string;
}): PassCallDecision {
  const { lookup, passId, merchant, path, now } = input;
  // #1904: the quote the attempt faced. It is copied from the route's price and the request,
  // never synthesised as a cheaper offer; the refusal returns the same route price.
  const quote: PassCallQuote | undefined = /^\d+$/.test(input.amountAtomic)
    ? {
        amountAtomic: input.amountAtomic,
        amountUsdc: atomicUsdcDecimal(input.amountAtomic),
        payee: merchant,
        resource: path,
        network: input.network ?? null,
      }
    : undefined;

  if (!lookup.ok) {
    return {
      allowed: false,
      status: 503,
      error: lookup.reason,
      reason:
        lookup.reason === "pass_store_unreachable"
          ? "the VouchGuard pass store could not be reached, so the pass could not be checked; no call was authorised."
          : "the VouchGuard pass store answered with a shape this service does not understand, so the pass could not be checked; no call was authorised.",
      passId,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  const pass = lookup.pass;
  if (pass === null) {
    return {
      allowed: false,
      status: 403,
      error: "pass_unknown",
      reason: `no VouchGuard pass matches this token; no call was authorised.`,
      passId,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  if (pass.revokedAt) {
    return {
      allowed: false,
      status: 403,
      error: "pass_revoked",
      reason: `pass ${pass.id} was revoked at ${pass.revokedAt}; a revoked pass cannot authorise a call.`,
      passId: pass.id,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  const expiresAt = Date.parse(pass.expiresAt);
  if (!Number.isFinite(expiresAt)) {
    return {
      allowed: false,
      status: 503,
      error: "pass_malformed",
      reason: `pass ${pass.id} has an expiry this service cannot read, so the call could not be authorised.`,
      passId: pass.id,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }
  if (expiresAt <= now.getTime()) {
    return {
      allowed: false,
      status: 403,
      error: "pass_expired",
      reason: `pass ${pass.id} expired at ${pass.expiresAt}; an expired pass cannot authorise a call.`,
      passId: pass.id,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  const allowedPayees = Array.isArray(pass.payees) ? pass.payees.filter((entry) => typeof entry === "string") : [];
  if (!allowedPayees.some((entry) => payeeMatches(entry, merchant))) {
    const listed = allowedPayees.length > 0 ? allowedPayees.join(", ") : "none";
    return {
      allowed: false,
      status: 403,
      error: "pass_payee_not_allowed",
      reason: `${merchant} is not in pass ${pass.id}'s approved payees (${listed}); no call was authorised.`,
      passId: pass.id,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  const cap = usdcToAtomic(pass.maxPerCallUsdc);
  // The route table already holds atomic units; the pass row holds a decimal string.
  const amount = /^\d+$/.test(input.amountAtomic) ? BigInt(input.amountAtomic) : null;
  if (cap === null || amount === null) {
    return {
      allowed: false,
      status: 503,
      error: "pass_malformed",
      reason: `pass ${pass.id} has a price or cap this service cannot read, so the call could not be authorised.`,
      passId: pass.id,
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  if (amount > cap) {
    return {
      allowed: false,
      status: 403,
      error: "pass_cap_exceeded",
      reason: `the ${path} route costs ${atomicUsdcLabel(input.amountAtomic)}, which is over this pass's $${pass.maxPerCallUsdc} per-purchase cap; no call was authorised.`,
      passId: pass.id,
      capUsdc: pass.maxPerCallUsdc,
      amountUsdc: atomicUsdcDecimal(input.amountAtomic),
      merchant,
      ...(quote === undefined ? {} : { quote }),
    };
  }

  // --- 24-hour (UTC day) cap ---
  // The pass ledger records one row per attempt (allowed or refused). The guard window is the
  // fixed UTC day (midnight → midnight UTC), the same window the pass-ledger summariser uses, so
  // the settler and the card agree. "per 24h" on the card was ambiguous; see MandateCard.tsx.
  if (pass.todayUsageAtomic === null) {
    return {
      allowed: false,
      status: 503,
      error: "pass_day_usage_unavailable",
      reason:
        `the pass ledger could not be read for pass ${pass.id}, so the 24-hour cap could not be checked; no call was authorised.`,
      passId: pass.id,
      merchant,
    };
  }
  const perDayCap = usdcToAtomic(pass.maxPerDayUsdc);
  // A usage string this service cannot read is not zero: treating it as zero would skip the cap.
  const todayUsage = /^\d+$/.test(pass.todayUsageAtomic) ? BigInt(pass.todayUsageAtomic) : null;
  if (perDayCap === null || todayUsage === null) {
    return {
      allowed: false,
      status: 503,
      error: "pass_malformed",
      reason: `pass ${pass.id} has a 24-hour cap or usage this service cannot read, so the call could not be authorised.`,
      passId: pass.id,
      merchant,
    };
  }
  if (todayUsage + amount > perDayCap) {
    return {
      allowed: false,
      status: 403,
      error: "pass_day_cap_exceeded",
      reason:
        `this pass has spent $${atomicUsdcDecimal(pass.todayUsageAtomic)} in the current UTC day, ` +
        `and the ${path} route costs ${atomicUsdcLabel(input.amountAtomic)}; ` +
        `that would exceed this pass's $${pass.maxPerDayUsdc} per-UTC-day cap. No call was authorised.`,
      passId: pass.id,
      capUsdc: pass.maxPerDayUsdc,
      amountUsdc: atomicUsdcDecimal(input.amountAtomic),
      merchant,
    };
  }

  return {
    allowed: true,
    authorisation: {
      passId: pass.id,
      capUsdc: pass.maxPerCallUsdc,
      amountUsdc: atomicUsdcDecimal(input.amountAtomic),
      merchant,
      quote: quote ?? {
        amountAtomic: input.amountAtomic,
        amountUsdc: atomicUsdcDecimal(input.amountAtomic),
        payee: merchant,
        resource: path,
        network: input.network ?? null,
      },
    },
  };
}

/* ------------------------------------------------------------------ *
 * The production store
 * ------------------------------------------------------------------ */

interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

interface PassRow {
  id?: unknown;
  max_per_call_usdc?: unknown;
  max_per_day_usdc?: unknown;
  expires_at?: unknown;
  revoked_at?: unknown;
  payees?: unknown;
}

function stringField(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function rowToPass(row: PassRow): PassRecord | null {
  const id = stringField(row.id);
  const maxPerCallUsdc = stringField(row.max_per_call_usdc);
  const maxPerDayUsdc = stringField(row.max_per_day_usdc);
  const expiresAt = stringField(row.expires_at);
  const payees = Array.isArray(row.payees) ? row.payees.filter((entry): entry is string => typeof entry === "string") : null;
  if (!id || !maxPerCallUsdc || !maxPerDayUsdc || !expiresAt || !Number.isFinite(Date.parse(expiresAt)) || payees === null) {
    return null;
  }
  return {
    id,
    maxPerCallUsdc,
    maxPerDayUsdc,
    expiresAt,
    revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
    payees,
    todayUsageAtomic: null,
  };
}

/**
 * Read the pass from the same Supabase project the pass dashboard writes to.
 * The service-role key is used the way the other hosted stores use it: the
 * query is by exact id and only the authorisation columns are selected. No
 * owner id or email hash is read, returned or logged.
 */
export function supabasePassSource(env: SupabaseEnv): PassSource | null {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    async lookup(id: string): Promise<PassLookup> {
      const params = new URLSearchParams({
        select: "id,max_per_call_usdc,max_per_day_usdc,expires_at,revoked_at,payees",
        id: `eq.${id}`,
        limit: "1",
      });
      try {
        const response = await fetch(`${base}/rest/v1/vouchguard_passes?${params.toString()}`, {
          headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
          cache: "no-store",
        });
        if (!response.ok) return { ok: false, reason: "pass_store_unreachable" };
        const rows = (await response.json()) as unknown;
        if (!Array.isArray(rows)) return { ok: false, reason: "pass_store_invalid_response" };
        const row = (rows as PassRow[]).find((entry) => entry && entry.id === id);
        if (!row) return { ok: true, pass: null };
        const pass = rowToPass(row);
        if (pass === null) return { ok: false, reason: "pass_store_invalid_response" };
        // Attach today's UTC-day usage from the pass ledger, or null when the ledger is silent.
        // The window is the fixed UTC day (midnight → midnight UTC), the same one the guard
        // enforces (`utcDayStartMs`) and the pass dashboard reduces the ledger by.
        const dayStartMs = Math.floor(Date.now() / 86_400_000) * 86_400_000;
        const dayStartISO = new Date(dayStartMs).toISOString();
        const dayEndISO = new Date(dayStartMs + 86_400_000).toISOString();
        // Rows, not a PostgREST aggregate: `select=sum(...)` is refused on this project
        // (`PGRST123: Use of aggregate functions is not allowed`, see admin-overview.ts), and a
        // refused aggregate would read as "no usage" instead of "ledger unreadable".
        const ledgerParams = new URLSearchParams({
          select: "amount_atomic",
          pass_id: `eq.${id}`,
          outcome: "eq.allowed",
          at: `gte.${dayStartISO},lt.${dayEndISO}`,
        });
        let todayUsageAtomic: string | null = null;
        try {
          const ledgerResponse = await fetch(`${base}/rest/v1/vouchguard_pass_ledger?${ledgerParams.toString()}`, {
            headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
            cache: "no-store",
          });
          if (ledgerResponse.ok) {
            const ledgerRows = (await ledgerResponse.json()) as unknown;
            if (Array.isArray(ledgerRows)) {
              let total = 0n;
              let readable = true;
              for (const row of ledgerRows) {
                const amount = (row as { amount_atomic?: unknown } | null)?.amount_atomic;
                if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
                  readable = false;
                  break;
                }
                total += BigInt(amount);
              }
              // An empty day is a measured zero; an unreadable row is not, and stays null.
              if (readable) todayUsageAtomic = total.toString();
            }
          }
        } catch {
          // Ledger read failed: leave todayUsageAtomic null so evaluatePassCall refuses.
        }
        return { ok: true, pass: { ...pass, todayUsageAtomic } };
      } catch {
        return { ok: false, reason: "pass_store_unreachable" };
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * The middleware
 * ------------------------------------------------------------------ */

function hasPaymentSignature(req: { header(name: string): string | undefined }): boolean {
  return Boolean(
    req.header("payment-signature") ||
      req.header("PAYMENT-SIGNATURE") ||
      req.header("x-payment") ||
      req.header("X-PAYMENT"),
  );
}

function refusalBody(refusal: PassRefusal) {
  return {
    error: refusal.error,
    title: "Refused by the VouchGuard pass",
    detail: refusal.reason,
    reason: refusal.reason,
    ...(refusal.passId ? { pass_id: refusal.passId } : {}),
    ...(refusal.capUsdc ? { cap_usdc: refusal.capUsdc } : {}),
    ...(refusal.amountUsdc ? { amount_usdc: refusal.amountUsdc } : {}),
    ...(refusal.merchant ? { merchant: refusal.merchant } : {}),
    ...(refusal.quote === undefined ? {} : { quote: refusal.quote }),
    is_retriable: false,
  };
}

export interface Intel402PassOptions {
  source: PassSource | null;
  prices: Intel402PassPrices;
  merchant?: string;
  now?: () => Date;
  /** The 402 network these routes settle on, copied into every quote (#1904). */
  network?: string;
}

export function intel402PassMiddleware(options: Intel402PassOptions): MiddlewareHandler {
  const merchant = options.merchant ?? INTEL402_PASS_PAYEE;
  const now = options.now ?? (() => new Date());

  return async (c, next) => {
    const header = c.req.header(PASS_HEADER);
    if (!header) return next();

    const route = INTEL402_PASS_ROUTES[c.req.path];
    if (!route || c.req.method !== "POST") return next();
    // A signed x402 payment keeps the existing rail; the pass layer does not
    // decide a call that already carries a settlement payload.
    if (hasPaymentSignature(c.req)) return next();

    const passId = header.trim();
    if (!passId) {
      return c.json(
        refusalBody({
          allowed: false,
          status: 403,
          error: "pass_malformed",
          reason: "the pass header is empty; no call was authorised.",
          merchant,
        }),
        403,
      );
    }

    if (!options.source) {
      return c.json(
        refusalBody({
          allowed: false,
          status: 503,
          error: "pass_store_not_configured",
          reason:
            "the VouchGuard pass store is not configured on this deployment, so the pass could not be checked; no call was authorised.",
          passId,
          merchant,
        }),
        503,
      );
    }

    let lookup: PassLookup;
    try {
      lookup = await options.source.lookup(passId);
    } catch {
      lookup = { ok: false, reason: "pass_store_unreachable" };
    }

    const decision = evaluatePassCall({
      lookup,
      passId,
      merchant,
      path: c.req.path,
      amountAtomic: options.prices[route],
      now: now(),
      ...(options.network === undefined ? {} : { network: options.network }),
    });

    if (!decision.allowed) {
      return c.json(refusalBody(decision), decision.status);
    }

    c.set("intel402Pass", decision.authorisation);
    c.header("x-vouchguard-pass-id", decision.authorisation.passId);
    c.header("x-vouchguard-pass-cap-usdc", decision.authorisation.capUsdc);
    await next();
  };
}

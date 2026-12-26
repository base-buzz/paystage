import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import {
  categorise,
  InvalidPayeeObservationError,
  type PayeeObservation,
} from "@paystage/policy";

import { API_KEY_ACCOUNT_VAR, type ApiKeyAccount } from "../api-keys.js";
import { consumeIntel402FreeCall, secondsUntilFreeTierReset } from "../free-tier.js";
import {
  EVM_ADDRESS_RE,
  type PayeeObservationStore,
} from "../payee-observation-store.js";
import { decodeSettlement } from "../settlement.js";
import type { PassAuthorisation } from "../pass-authorisation.js";
import { recordEvent, sourceFromHeaders } from "../telemetry.js";
import {
  SELLER_COUNT_CAPTURE_DATE,
  SELLER_COUNT_POPULATION,
  SINGLE_SELLER_POPULATION,
  SNAPSHOT,
  categorySlugs,
  findCategory,
  findResource,
  findSeller,
  normaliseHost,
  resourceMethods,
  roundUsd,
  type CategoryStats,
  type Seller,
} from "../intel402-catalogue.js";

/**
 * `api.paystage.xyz/v1/intel402/*` — the four intelligence routes intel402 prices
 * (2¢ seller, 3¢ category, 1¢ cost, 2¢ wallet observations).
 *
 * Why hosted here and not on `intel402.xyz`: that host is a Cloudflare Pages project, and a
 * Worker cannot claim a hostname Pages still owns — the trap that took 402board.com down for
 * a day. The decision is recorded in the ops decisions log; the pages point here.
 *
 * The body is the product, so it follows `docs/specs/intel402-response-body.md` exactly:
 * `price_paid` is always present, `receipt` carries the settlement, `question` is echoed, and
 * every value the committed snapshot cannot support is **absent with a note** rather than null.
 */

/** Atomic USDC amounts (6 decimals), one per route. These are the prices the site states. */
export const INTEL402_PRICES = {
  seller: "20000",
  category: "30000",
  cost: "10000",
  wallet: "20000",
} as const;

/** Schema tag for the paid wallet-observation answer (#1277). */
export const INTEL402_WALLET_SCHEMA = "paystage.wallet-observation.v1";

/**
 * The sources `bin/payee-collect.mjs` asks, with the fields each owns. A source with no row in the
 * pinned snapshot is reported as `unknown` in the paid answer; the route never turns an absent row
 * into a `false`. GoPlus emits rows only for positive flags, so an all-negative GoPlus answer also
 * appears here as unknown rather than as a clean bill — absence is never sold as a negative fact.
 */
const EXPECTED_OBSERVATION_SOURCES = [
  { source: "base-rpc eth_getCode", fields: ["code"] },
  { source: "base-rpc eth_getTransactionCount", fields: ["nonce"] },
  { source: "base-rpc eth_getTransactionCount (first outbound tx)", fields: ["first_seen"] },
  { source: "base-rpc eth_call balanceOf", fields: ["holds_asset"] },
  { source: "GoPlus address_security", fields: ["goplus"] },
  { source: "OFAC SDN list (@paystage/preflight)", fields: ["sanctions"] },
  { source: "PayStage known-drainers list", fields: ["drainer"] },
  { source: "PayStage non-receivable list", fields: ["non_receivable"] },
] as const;

/**
 * The public list behind a `not_in_snapshot` refusal (#1018): the 106-row missing-API list,
 * rendered with the four paths probed and the date each row was read. A refusal that only says
 * "not in the snapshot" leaves the caller nowhere to go; this is where it goes.
 */
export const MISSING_API_HELP = "https://intel402.xyz/missing-api";

const MAX_CALLS = 1_000_000;

interface Intel402Options {
  /** eip155:8453 in production; the test harness runs eip155:84532. */
  network?: string;
  /** Stored payee observations (#310); the paid wallet route is a read over this store, not a collector. */
  payeeObservationStore?: PayeeObservationStore;
}

function pricePaid(amountAtomic: string, network: string) {
  return { amount_atomic: amountAtomic, network, asset: "USDC" };
}

/**
 * The snapshot's own dates on every response, so a reader can tell a current answer from a stale one.
 *
 * `as_of` is the one date (#1863/R850): the date the data is true for, the snapshot's `verifiedOn`.
 * `date` carries the same census capture date, and `generated_at` is metadata beside `as_of` -- never
 * a substitute for it.
 */
function snapshotMeta() {
  return {
    as_of: SNAPSHOT.verifiedOn,
    date: SNAPSHOT.verifiedOn,
    generated_at: SNAPSHOT.generatedAt,
    census: {
      date: SNAPSHOT.snapshot.census.date,
      hosts: SNAPSHOT.snapshot.census.hosts,
    },
    atlas: {
      date: SNAPSHOT.snapshot.atlas.date,
      origins: SNAPSHOT.snapshot.atlas.origins,
      routes: SNAPSHOT.snapshot.atlas.routes,
    },
    probe: {
      date: SNAPSHOT.snapshot.probe.date,
      hosts: SNAPSHOT.snapshot.probe.hosts,
    },
  };
}

function unknownProblem(field: string, detail: string) {
  return {
    error: "not_in_snapshot",
    title: "Not in the current census snapshot",
    detail,
    field,
    is_retriable: false,
    help: MISSING_API_HELP,
    snapshot: snapshotMeta(),
  };
}

type SellerLookup =
  | { ok: true; seller: Seller }
  | { ok: false; status: 400 | 404; body: Record<string, unknown> };

/**
 * The seller route's query validation, shared by the paid-path prevalidation below and the
 * handler itself so the two can never disagree on what is a valid `?host=`.
 */
function lookupSeller(raw: string | undefined): SellerLookup {
  if (!raw) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "missing_query",
        detail: "Pass ?host=<seller host>.",
        field: "host",
        is_retriable: false,
      },
    };
  }
  const host = normaliseHost(raw);
  if (!host) {
    return {
      ok: false,
      status: 400,
      body: {
        error: "invalid_query",
        detail: "`host` must be a DNS name, with or without a scheme.",
        field: "host",
        is_retriable: false,
      },
    };
  }
  const seller = findSeller(host);
  if (!seller) {
    return {
      ok: false,
      status: 404,
      body: unknownProblem(
        "host",
        `${host} is not in the ${SNAPSHOT.verifiedOn} census snapshot (${SNAPSHOT.snapshot.census.hosts} hosts) or the ` +
          `${SNAPSHOT.snapshot.atlas.date} tools atlas; no payment was settled.`,
      ),
    };
  }
  return { ok: true, seller };
}

/**
 * Validate `POST /v1/intel402/seller` before the payment gate when the caller presents a
 * payment signature (#1525).
 *
 * The route settles before the resource runs (`upfront`), so a malformed or unknown host would
 * otherwise be charged before the handler could answer 400/404. Unpaid requests are left alone
 * so discovery still receives the normal 402 challenge.
 */
export function intel402SellerPrevalidationMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method !== "POST" || c.req.path !== "/v1/intel402/seller") return next();
    const hasPayment =
      c.req.header("payment-signature") ||
      c.req.header("PAYMENT-SIGNATURE") ||
      c.req.header("x-payment") ||
      c.req.header("X-PAYMENT");
    if (!hasPayment) return next();
    const lookup = lookupSeller(c.req.query("host"));
    if (!lookup.ok) return c.json(lookup.body, lookup.status);
    return next();
  };
}

/** A percentage with one decimal, negative when the seller is cheaper than its category. */
function percentDifference(value: number, reference: number): number {
  return Math.round(((value - reference) / reference) * 1000) / 10;
}

function comparisonNote(seller: Seller, category: CategoryStats): string | null {
  if (category.priceP50Usd <= 0 || seller.minPriceUsd === undefined) return null;
  const ratio = seller.minPriceUsd / category.priceP50Usd;
  if (ratio <= 2 && ratio >= 0.5) return null;
  return `price is ${ratio.toFixed(1)}x the ${category.slug} category median of $${category.priceP50Usd} per call`;
}

function sellerAnswer(seller: Seller) {
  /**
   * **Payability, not presence (#610).** A registration asserts that a seller exists, not that it can be
   * paid. What this route can prove is narrower, and only for a host the checked-sellers probe actually
   * called: on the verified date, did a probed endpoint answer a valid x402 challenge?
   *
   * `true`/`false` only when the probe measured it; otherwise the field is omitted and `notes` says
   * unknown. A host that was never probed is `in the census, not probed` — never `live: true` and
   * never `payable: false`.
   */
  const probed = seller.probed;
  const payable = probed && typeof seller.challengeCorrect === "boolean"
    ? seller.challengeCorrect === true && (seller.endpointsCorrect ?? 0) > 0
    : null;
  const slug = seller.categories[0] ?? "other";
  const category = seller.categories.length > 0 ? findCategory(slug) : null;
  const notes: string[] = [];

  if (seller.probed) {
    notes.push(
      `live reflects the checked-sellers probe on ${seller.lastVerifiedOn}, not a request-time check; ` +
        "the host is in the census and the checked-sellers snapshot",
    );
    notes.push("unknown: no uptime observation in the snapshot");
    notes.push("unknown: no response-time observation in the snapshot");
    notes.push(
      seller.census?.name
        ? `name is the current census listing name (${seller.census.name}), not a probed display name`
        : "unknown: no display name observed in the snapshot",
    );
  } else {
    notes.push(
      `liveness: in the census, not probed — this host is in the ${SNAPSHOT.snapshot.census.date} census snapshot ` +
        `and was not called by the checked-sellers probe (${SNAPSHOT.snapshot.probe.date})`,
    );
    notes.push("unknown: no uptime or response-time observation for this host");
    if (seller.census?.name) notes.push(`name is the current census listing name (${seller.census.name})`);
  }
  notes.push(
    `snapshot date ${SNAPSHOT.verifiedOn}: census ${SNAPSHOT.snapshot.census.date} ` +
      `(${SNAPSHOT.snapshot.census.hosts} host listings), tools atlas ${SNAPSHOT.snapshot.atlas.date} ` +
      `(${SNAPSHOT.snapshot.atlas.origins} origins, ${SNAPSHOT.snapshot.atlas.routes} routes), ` +
      `probe ${SNAPSHOT.snapshot.probe.date} (${SNAPSHOT.snapshot.probe.hosts} hosts)`,
  );

  if (seller.routes !== undefined) {
    notes.push(
      `route_count ${seller.routes} is the host's published route total in the ${seller.routeCountAsOf ?? SNAPSHOT.snapshot.atlas.date} ` +
        "tools atlas; it is a published count, not a settlement count or a probe count",
    );
    if (seller.priceBand) {
      notes.push(
        `price_band is the advertised per-call price distribution across ${seller.priceBand.priced_routes} priced routes in the ` +
          `tools atlas; max excludes routes above 100x the host median or with a malformed price (${seller.priceBand.flagged_routes} flagged)`,
      );
    }
    if (seller.topRoutes.length > 0) {
      notes.push(
        `top_routes is a sample of ${seller.topRoutes.length} of ${seller.routes} routes, highest advertised price first, ` +
          "excluding malformed and outlier prices",
      );
    }
  } else {
    notes.push(`unknown: no route list in the ${SNAPSHOT.snapshot.atlas.date} tools atlas snapshot`);
    notes.push(`unknown: no advertised price in the ${SNAPSHOT.verifiedOn} snapshot`);
  }
  if (!probed) notes.push("payable: unknown — the checked-sellers probe did not call this host");

  if (seller.demand) {
    notes.push(
      `settlement_7d.income_usd is x402scan's recipient-level valueUsd captured ${seller.demand.capturedOn}; ` +
        "it is not this host's call count and may include other resources paid to the same address",
    );
  } else {
    notes.push("unknown: no settlement observed");
  }
  if (probed && payable === null) {
    notes.push("unknown: the probe did not record whether a challenge was answered");
  }
  if (seller.categories.length > 1) {
    notes.push(`multi-category seller: ${seller.categories.join(", ")}; category block uses ${slug}`);
  }
  if (category) {
    const comparison = comparisonNote(seller, category);
    if (comparison) notes.push(comparison);
  }

  return {
    ...(payable === null
      ? {}
      : {
          payable,
          payable_checked: {
            field: "challengeCorrect",
            meaning: "a probed endpoint answered a valid x402 challenge on the verified date",
            verified_on: seller.lastVerifiedOn,
            ...(typeof seller.endpointsCorrect === "number" ? { endpoints_correct: seller.endpointsCorrect } : {}),
            ...(typeof seller.endpointsChecked === "number" ? { endpoints_checked: seller.endpointsChecked } : {}),
          },
        }),
    ...(probed ? { live: true } : {}),
    probed,
    liveness: probed
      ? `answered a valid x402 challenge in the checked-sellers probe on ${seller.lastVerifiedOn}`
      : "in the census, not probed",
    in_census: seller.inCensus,
    snapshot_date: SNAPSHOT.verifiedOn,
    verified_by: seller.verifiedSource,
    last_verified: seller.lastVerifiedOn,
    ...(seller.minPriceUsd !== undefined ? { price_usd: { min: seller.minPriceUsd, unit: "per call" } } : {}),
    ...(seller.priceBand ? { price_band: seller.priceBand } : {}),
    ...(seller.routes !== undefined
      ? { route_count: seller.routes, route_count_as_of: seller.routeCountAsOf ?? SNAPSHOT.snapshot.atlas.date }
      : {}),
    ...(seller.topRoutes.length > 0 ? { top_routes: seller.topRoutes } : {}),
    ...(seller.demand ? { settlement_7d: { income_usd: seller.demand.valueUsd } } : {}),
    ...(seller.census
      ? {
          census: {
            name: seller.census.name,
            listed: seller.census.listed,
            settled: seller.census.settled,
            provenance: seller.census.provenance,
            ...(seller.census.networks ? { networks: seller.census.networks } : {}),
            ...(typeof seller.census.transfers_7d === "number" ? { transfers_7d: seller.census.transfers_7d } : {}),
            ...(typeof seller.census.payers_7d === "number" ? { payers_7d: seller.census.payers_7d } : {}),
            ...(typeof seller.census.income_7d_usd === "number" ? { income_7d_usd: seller.census.income_7d_usd } : {}),
            captured_on: seller.census.captured_on,
          },
        }
      : {}),
    category: category
      ? {
          slug: category.slug,
          sellers: category.sellers,
          countPopulation: SELLER_COUNT_POPULATION,
          captureDate: SELLER_COUNT_CAPTURE_DATE,
          price_p50_usd: category.priceP50Usd,
        }
      : {
          slug,
          sellers: 1,
          countPopulation: SINGLE_SELLER_POPULATION,
          captureDate: SELLER_COUNT_CAPTURE_DATE,
        },
    notes,
  };
}

function categoryAnswer(category: CategoryStats) {
  const ranked = category.topSellers;
  const notes = [
    `prices are each seller's lowest advertised price in the ${SNAPSHOT.verifiedOn} snapshot ` +
      `(census ${SNAPSHOT.snapshot.census.date}, tools atlas ${SNAPSHOT.snapshot.atlas.date})`,
    `unknown: share_answering — the snapshot is the ${SNAPSHOT.snapshot.census.hosts}-host census and only ` +
      `${SNAPSHOT.snapshot.probe.hosts} hosts were called by the checked-sellers probe (${SNAPSHOT.snapshot.probe.date}), ` +
      "so a share would mix probed and unprobed hosts",
  ];
  if (ranked.length > 0) {
    notes.push(
      `top_sellers is ordered by x402scan-attributed payments captured ${ranked[0]?.demand?.capturedOn ?? SNAPSHOT.verifiedOn}; ` +
        "a seller with no x402scan match is not ranked",
    );
  }
  if (ranked.length < 3) {
    notes.push(`only ${ranked.length} seller(s) in this category have x402scan attribution; the rest are unranked, not absent`);
  }
  return {
    sellers: category.sellers,
    countPopulation: SELLER_COUNT_POPULATION,
    captureDate: SELLER_COUNT_CAPTURE_DATE,
    price_p50_usd: category.priceP50Usd,
    price_p90_usd: category.priceP90Usd,
    top_sellers: ranked.map((seller) => ({
      host: seller.host,
      ...(seller.minPriceUsd !== undefined ? { price_usd: seller.minPriceUsd } : {}),
      ...(seller.routes !== undefined ? { routes: seller.routes } : {}),
      attributed_payments: seller.demand?.payments ?? 0,
      attributed_value_usd: seller.demand?.valueUsd ?? 0,
      captured_on: seller.demand?.capturedOn ?? SNAPSHOT.verifiedOn,
    })),
    notes,
  };
}


/**
 * A request that is actually asking for a preview, not an indexer's bare probe.
 *
 * x402 indexers (CDP's validator, x402scan) probe a paid route with no query to check
 * that it answers 402. The free preview used to consume that probe and answer its own
 * 400 `missing_query`, so the route looked like it never challenged and was rejected.
 * Only a POST carrying the route's required query parameter is a preview call; every
 * other request falls through to the payment middleware and receives the 402 challenge.
 */
function isWellFormedPreviewRequest(c: Context): boolean {
  if (c.req.method !== "POST") return false;
  if (c.req.path === "/v1/intel402/seller" || c.req.path === "/v1/intel402/cost") {
    return Boolean(c.req.query("host")?.trim());
  }
  if (c.req.path === "/v1/intel402/category") return Boolean(c.req.query("c")?.trim());
  if (c.req.path === "/v1/intel402/wallet") return Boolean(c.req.query("address")?.trim());
  return false;
}

/** A caller that brings a payment signature is a paid call, even while the preview is on. */
function hasPaymentSignature(c: Context): boolean {
  return Boolean(c.req.header("payment-signature") || c.req.header("x-payment"));
}

/**
 * The free preview (#intel402-free, operator 2026-12-03).
 *
 * `INTEL402_FREE_MODE=1` answers the four routes **without a 402** for a well-formed unpaid preview call, capped at
 * `INTEL402_FREE_DAILY_LIMIT` calls per IP per day. It is a flag rather than a deletion because "free for now" has an end date, and reconstructing a
 * paywall is worse than flipping a switch back.
 *
 * The four routes stay in the x402 price table while the preview is on. The preview marks a served request with
 * `paystageFree` so the gate is skipped for it; a bare unpaid probe (no required query) or a caller carrying a payment signature
 * goes through the gate instead, so indexers see the route's 402 and a paid call can settle and be indexed.
 *
 * Three things a free answer must do to stay sellable later, all of them here: it is **labelled** (`x-intel402-mode: free` on the response *and*
 * `free_preview` in the body), it is **metered** (a 429 that names the cap and the reset), and it is **logged** (the same telemetry path a paid call
 * takes, so turning the flag off does not also lose the record of what demand looked like).
 *
 * **Logging is the #921 fix.** This middleware used to label and meter without writing an `events` row, while the paid `/seller` handler wrote one
 * with `demand_host`. That made the free path — the one most callers use — the one path whose demand was invisible. The row is written here only when
 * the route produced a preview: a 429 cap refusal, a 400 or a 404 is not demand and never reaches the writer.
 */
/**
 * The key is identity, not payment (#1636). Every keyed preview and keyed over-limit answer says it.
 */
export const INTEL402_KEY_IDENTITY_NOTE =
  "The API key is identity and allowance, not payment: it names the account the 20/day allowance is counted against, and x402 stays the payment above the allowance.";

export function intel402FreeMiddleware(options: { enabled: boolean; network?: string }): MiddlewareHandler {
  const network = options.network ?? "eip155:8453";
  return async (c, next) => {
    if (!options.enabled) return next();
    if (hasPaymentSignature(c)) return next();
    if (!isWellFormedPreviewRequest(c)) return next();

    const account = (c.get(API_KEY_ACCOUNT_VAR as never) ?? null) as
      | Pick<ApiKeyAccount, "id" | "owner_address" | "key_prefix">
      | null;
    const call = consumeIntel402FreeCall(c.req.raw, {}, account);
    if (!call.allowed) {
      const resetsInSeconds = secondsUntilFreeTierReset();
      if (account) {
        /**
         * A keyed call over its per-key allowance goes to x402, never to a keyed bypass (#1631, #1636):
         * the key is identity + allowance; above the allowance the paid route is the answer. The 402
         * answer says whose allowance was spent so an agent can tell a key limit from a missing payment.
         */
        await next();
        const res = c.res;
        const headers = new Headers(res.headers);
        headers.set("x-intel402-mode", "keyed");
        headers.set("x-intel402-cap", String(call.limit));
        headers.set("x-intel402-remaining", "0");
        headers.set("x-intel402-limit-scope", "key");
        headers.set("x-intel402-key-prefix", account.key_prefix);
        headers.set("x-paystage-free-tier", "exhausted");
        if (headers.get("content-type")?.includes("application/json")) {
          try {
            const body = await res.clone().json();
            if (body && typeof body === "object" && !Array.isArray(body) && !("free_preview" in body)) {
              const patched = {
                ...body,
                free_preview: {
                  mode: "free",
                  limited: true,
                  scope: "key_account",
                  key_prefix: account.key_prefix,
                  limit_per_day: call.limit,
                  remaining_today: 0,
                  resets_in_seconds: resetsInSeconds,
                  note: "the key's daily preview allowance is spent; the paid route has no daily cap and is the next step",
                  identity_not_payment: INTEL402_KEY_IDENTITY_NOTE,
                },
              };
              c.res = new Response(JSON.stringify(patched), { status: res.status, headers });
              return;
            }
          } catch {
            /* a non-JSON challenge still carries the headers above */
          }
        }
        c.res = new Response(res.body, { status: res.status, headers });
        return;
      }
      c.header("x-intel402-mode", "free");
      c.header("x-intel402-cap", String(call.limit));
      c.header("retry-after", String(resetsInSeconds));
      return c.json(
        {
          error: "free_cap",
          detail: `The free preview allows ${call.limit} calls per IP per day. The paid route has no daily cap.`,
          limit_per_day: call.limit,
          resets_in_seconds: resetsInSeconds,
          is_retriable: true,
          free_preview: true,
        },
        429,
      );
    }

    /**
     * The shared `/seller` handler would otherwise write the same demand row (#662). Mark the request so it skips its
     * write and this middleware owns it: one call, one row, whichever mode served it.
     *
     * `paystageFree` is what skips the x402 payment middleware for a served preview; the routes stay priced so that
     * probes and paid calls still reach the gate.
     */
    c.set("intel402Free", true);
    c.set("paystageFree", true);

    await next();

    const res = c.res;
    const headers = new Headers(res.headers);
    headers.set("x-intel402-mode", "free");
    headers.set("x-intel402-cap", String(call.limit));
    headers.set("x-intel402-remaining", String(call.remaining));
    if (account) headers.set("x-intel402-limit-scope", "key");

    /** Before the body is patched, because a non-JSON answer still came from a request that named a host. */
    recordFreePreviewDemand(c, network);

    /**
     * The body says it too. A free answer that is byte-identical to a paid one makes the paid one unsellable the day the flag flips back, and a header
     * is easy for a client to drop. Only JSON is touched, and only by adding a field — nothing the paid shape promises is removed.
     */
    if (!headers.get("content-type")?.includes("application/json")) {
      c.res = new Response(res.body, { status: res.status, headers });
      return;
    }
    try {
      const body = await res.clone().json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const patched = {
          ...body,
          free_preview: {
            mode: "free",
            scope: account ? "key_account" : "ip",
            ...(account ? { key_prefix: account.key_prefix } : {}),
            note: "free preview; the paid route returns the same answer with a receipt",
            limit_per_day: call.limit,
            remaining_today: call.remaining,
            identity_not_payment: INTEL402_KEY_IDENTITY_NOTE,
          },
        };
        c.res = new Response(JSON.stringify(patched), { status: res.status, headers });
        return;
      }
    } catch {
      /* a body that is not JSON is left exactly as the handler wrote it */
    }
    c.res = new Response(res.body, { status: res.status, headers });
  };

}

/**
 * Write the free path's demand row the way the paid `/seller` handler does (#662, #921, #1010).
 *
 * **Same derivation, not a second one:** the host is normalised with `normaliseHost` and resolved with `findSeller`, exactly the two calls the paid
 * handler makes, so the row carries the snapshot's spelling of the host rather than whatever the caller typed.
 *
 * **A well-formed host that is absent from the snapshot is recorded as `unserved` (#1010).** That request is the only demand signal that needs no
 * inference: somebody asked about a host we cannot answer, and before this row existed the refusal path returned a 404 and wrote nothing, so the
 * one lead worth following was the one the log threw away. It is still the same cap (the middleware consumed the call before the handler ran) and
 * the same request: the response stays a 404, a miss is not a sale.
 *
 * A missing or malformed `host` answers 400 and names no demand; a cap refusal is a 429 that never reaches this function; and a request labelled
 * `our-probe` is our own uptime/canary probe, not a buyer asking — recording it would manufacture demand out of our own measurement.
 *
 * The free middleware also wraps `/v1/intel402/category` and `/v1/intel402/cost`. Category targets no host, and cost is a GET price quote with no paid
 * logging counterpart, so neither writes a demand row here; `/seller` is the route whose paid twin sets `demand_host`.
 */
function recordFreePreviewDemand(c: Context, network: string): void {
  if (c.req.path !== "/v1/intel402/seller") return;

  const raw = c.req.query("host");
  if (!raw) return;
  const normalised = normaliseHost(raw);
  if (!normalised) return;
  const seller = findSeller(normalised);

  const status = c.res.status;
  const answered = status >= 200 && status < 300 && seller !== null;
  const unserved = status === 404 && seller === null;
  if (!answered && !unserved) return;

  const source = sourceFromHeaders({ header: (n: string) => c.req.header(n) });
  if (unserved && source === "our-probe") return;

  /** `c.env` is undefined in unit tests that call the app directly; an absent binding must skip telemetry, not throw a 500. */
  const env = (c.env ?? {}) as { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string };
  let waitUntil: ((p: Promise<unknown>) => void) | undefined;
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === "function") waitUntil = (p) => ctx.waitUntil(p);
  } catch {
    waitUntil = undefined;
  }

  try {
    recordEvent(
      { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY },
      {
        tool: "intel402.seller",
        decision: answered ? "answered" : "unserved",
        network,
        source,
        reason_codes: [],
        channel: null,
        demand_host: seller ? seller.host : normalised,
      },
      waitUntil,
    );
  } catch (error) {
    /** Telemetry must never be able to fail the preview it is describing. */
    console.log(JSON.stringify({ level: "warn", msg: "free_preview_telemetry_failed", detail: String(error) }));
  }
}

/** Atomic USDC from the snapshot's USD number, so the quote and the challenge cannot disagree. */
function atomicAmount(priceUsd: number): string {
  return BigInt(Math.round(priceUsd * 1_000_000)).toString();
}

/** The hostname of an absolute resource URL, or `null` when the input is a path. */
function resourceHostname(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function createIntel402Routes(options: Intel402Options = {}): Hono {
  const network = options.network ?? "eip155:8453";
  const routes = new Hono();

  /**
   * POST, per the contract. A GET is not a cheaper way to read the answer — the x402 gate only
   * prices the methods in its route table, so a GET that reached the handler would be a free
   * read. It 404s instead.
   */
  routes.post("/v1/intel402/seller", (c) => {
    const lookup = lookupSeller(c.req.query("host"));
    if (!lookup.ok) return c.json(lookup.body, lookup.status);
    const { seller } = lookup;
    /**
     * **Paid demand is recorded here, and only when it names a host (#662).**
     *
     * A caller that pays to ask "what is this seller" about a host we have not verified is the warmest lead the product can produce: an agent looked for it and found
     * nothing. It records a hostname the caller typed — no person, no IP, no user agent — and it is written with `waitUntil` so the write outlives the response; the
     * missing `waitUntil` is why `x402_guard` rows were silently absent for a month (measured 2026-11-25).
     *
     * A free preview is logged by `intel402FreeMiddleware` instead (#921), which sets `intel402Free` before this handler runs. Skipping the paid write here keeps
     * one row per call: sharing a handler must not mean counting a free call twice.
     */
    if (c.get("intel402Free" as never) !== true) {
      /** `c.env` is undefined in unit tests that call the app directly; an absent binding must skip telemetry, not throw a 500. */
      const env = (c.env ?? {}) as { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string };
      recordEvent(
        { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY },
        {
          tool: "intel402.seller",
          decision: "answered",
          network,
          source: sourceFromHeaders({ header: (n: string) => c.req.header(n) }),
          reason_codes: [],
          channel: null,
          demand_host: seller.host,
        },
        (p: Promise<unknown>) => c.executionCtx?.waitUntil?.(p),
      );
    }

    return c.json({
      host: seller.host,
      question: "what is this seller",
      answer: sellerAnswer(seller),
      price_paid: pricePaid(INTEL402_PRICES.seller, network),
      /**
       * **What was verified, and when — so a reader can tell a checked seller from a remembered one (#649).**
       *
       * The page has wanted a "verified" column since 2026-12-03; the answer carried none, so a column would have rendered nothing. This is the honest minimum the route
       * can say: the seller was found in the snapshot, the snapshot carries a verified date, and **it is not a claim that the seller can be paid right now** — the route
       * cannot prove that, and says so by naming only what it checked.
       */
      snapshot: snapshotMeta(),
      verified: {
        in_snapshot: true,
        in_census: seller.inCensus,
        probed: seller.probed,
        snapshot_verified_on: SNAPSHOT.verifiedOn,
        means: seller.probed
          ? "this host was in the checked-sellers probe of 2026-11-27 and the current census snapshot; it is not a promise that the seller is reachable or solvent"
          : "this host is in the current census snapshot and was not called by the checked-sellers probe; it is not a claim that the host is live or payable",
      },
    });
  });

  routes.post("/v1/intel402/category", (c) => {
    const slug = c.req.query("c");
    if (!slug) {
      return c.json(
        { error: "missing_query", detail: "Pass ?c=<category slug>.", field: "c", is_retriable: false },
        400,
      );
    }
    const category = findCategory(slug.trim().toLowerCase());
    if (!category) {
      return c.json(
        {
          error: "category_not_found",
          title: "Category not in the snapshot",
          detail: `Category "${slug}" is not in the ${SNAPSHOT.verifiedOn} census snapshot; no payment was settled.`,
          field: "c",
          is_retriable: false,
          snapshot: snapshotMeta(),
          available: categorySlugs(),
        },
        404,
      );
    }
    return c.json({
      category: category.slug,
      question: "what does this category cost",
      answer: categoryAnswer(category),
      price_paid: pricePaid(INTEL402_PRICES.category, network),
      snapshot: snapshotMeta(),
    });
  });

  /**
   * **A pre-purchase quote for one request (#772).**
   *
   * The paid routes answer questions *about* a seller or a call count. A buyer deciding whether to sign
   * needs a different thing: the price of the exact request it is about to send, named back to it, before
   * any payment. That is this GET — free on purpose, because charging for the price is charging before
   * the buyer knows whether to buy, and because a quote that costs a call cannot be used to decide
   * whether to make one.
   *
   * The number is the snapshot row's `priceUsd`, converted to atomic USDC; nothing here types a price.
   * It is a GET so it never enters the x402 price table, which is keyed on `POST /v1/intel402/cost`.
   */
  routes.get("/v1/intel402/cost", (c) => {
    const rawHost = c.req.query("host");
    const rawResource = c.req.query("resource");
    if (!rawHost) {
      return c.json(
        { error: "missing_query", detail: "Pass ?host=<seller host>&resource=<request path or URL>.", field: "host", is_retriable: false },
        400,
      );
    }
    const host = normaliseHost(rawHost);
    if (!host) {
      return c.json(
        { error: "invalid_query", detail: "`host` must be a DNS name, with or without a scheme.", field: "host", is_retriable: false },
        400,
      );
    }
    if (!rawResource) {
      return c.json(
        {
          error: "missing_query",
          detail: "Pass ?resource=<the request path or advertised URL> so the quote names the request it priced.",
          field: "resource",
          is_retriable: false,
        },
        400,
      );
    }
    const namedHost = resourceHostname(rawResource);
    if (namedHost !== null && namedHost !== host) {
      return c.json(
        {
          error: "invalid_query",
          detail: `\`resource\` names ${namedHost}, but \`host\` is ${host}; a quote for one request cannot mix two sellers.`,
          field: "resource",
          is_retriable: false,
        },
        400,
      );
    }
    const method = c.req.query("method")?.trim().toUpperCase() || undefined;
    const seller = findSeller(host);
    if (!seller) {
      return c.json(
        unknownProblem(
          "host",
          `${host} is not in the ${SNAPSHOT.verifiedOn} census snapshot (${SNAPSHOT.snapshot.census.hosts} hosts) or the ` +
            `${SNAPSHOT.snapshot.atlas.date} tools atlas; no quote was produced.`,
        ),
        404,
      );
    }
    const row = findResource(host, rawResource, method);
    if (!row) {
      const methods = resourceMethods(host, rawResource);
      return c.json(
        {
          error: "resource_not_in_snapshot",
          title: "Request not in the snapshot",
          detail:
            methods.length > 0 && method
              ? `${host} is in the census snapshot, but ${method} is not a method the snapshot priced for this resource; it priced ${methods.join(", ")}. No quote was produced.`
              : `${host} is in the census snapshot, but has no priced probe row for ${rawResource}. No quote was produced.`,
          field: methods.length > 0 && method ? "method" : "resource",
          ...(methods.length > 0 ? { available_methods: methods } : {}),
          is_retriable: false,
          help: MISSING_API_HELP,
          snapshot: snapshotMeta(),
        },
        404,
      );
    }
    const notes = [
      `price is the snapshot row's advertised amount, verified ${row.lastVerifiedOn}; it is not a request-time probe`,
      "excludes the buyer's gas and any upstream surcharge the seller adds",
      "free to read: this quote is not a paid call and carries no settlement receipt",
    ];
    if (seller.minPriceUsd !== undefined && row.priceUsd !== seller.minPriceUsd) {
      notes.push(
        `this request is $${row.priceUsd}, above the seller's lowest advertised price of $${seller.minPriceUsd} for another route`,
      );
    }
    return c.json({
      question: "what does this request cost",
      request: {
        host: row.host,
        resource: row.resource,
        method: row.method,
        category: row.category,
      },
      quote: {
        amount_usd: row.priceUsd,
        amount_atomic: atomicAmount(row.priceUsd),
        asset: "USDC",
        network,
        unit: row.priceUnit ?? "request",
        chain: row.chain,
        chains: row.chains ?? [row.chain],
        verified_on: row.lastVerifiedOn,
        verified_by: row.verifiedSource,
        snapshot_generated_at: SNAPSHOT.generatedAt,
        snapshot_verified_on: SNAPSHOT.verifiedOn,
        pay_to: row.payTo,
        challenge_bytes: row.challengeBytes,
      },
      notes,
      snapshot: snapshotMeta(),
    });
  });

  routes.post("/v1/intel402/cost", (c) => {
    const rawHost = c.req.query("host");
    const rawCalls = c.req.query("calls") ?? "100";
    if (!rawHost) {
      return c.json(
        { error: "missing_query", detail: "Pass ?host=<seller host>.", field: "host", is_retriable: false },
        400,
      );
    }
    const host = normaliseHost(rawHost);
    if (!host) {
      return c.json(
        { error: "invalid_query", detail: "`host` must be a DNS name, with or without a scheme.", field: "host", is_retriable: false },
        400,
      );
    }
    const calls = Number(rawCalls);
    if (!Number.isInteger(calls) || calls < 1 || calls > MAX_CALLS) {
      return c.json(
        { error: "invalid_query", detail: `\`calls\` must be an integer from 1 to ${MAX_CALLS}.`, field: "calls", is_retriable: false },
        400,
      );
    }
    const seller = findSeller(host);
    if (!seller) {
      return c.json(
        unknownProblem(
          "host",
          `${host} is not in the ${SNAPSHOT.verifiedOn} census snapshot (${SNAPSHOT.snapshot.census.hosts} hosts) or the ` +
            `${SNAPSHOT.snapshot.atlas.date} tools atlas; no payment was settled.`,
        ),
        404,
      );
    }
    const category = seller.categories.length > 0 ? findCategory(seller.categories[0] ?? "other") : null;
    if (seller.minPriceUsd === undefined || !category || category.priceP50Usd <= 0) {
      return c.json(
        {
          error: "quote_unavailable",
          title: "No category price for this host",
          detail:
            `${host} is in the ${SNAPSHOT.verifiedOn} census snapshot, but has no advertised category price ` +
            "to compare against; no payment was settled.",
          field: "host",
          is_retriable: false,
          snapshot: snapshotMeta(),
        },
        404,
      );
    }
    const perCall = seller.minPriceUsd;
    const total = roundUsd(perCall * calls);
    const difference = percentDifference(perCall, category.priceP50Usd);
    const direction = difference < 0 ? "below" : "above";
    return c.json({
      host: seller.host,
      calls,
      question: `what will ${calls} calls cost`,
      answer: {
        total_usd: total,
        per_call_usd: perCall,
        category_median_usd: category.priceP50Usd,
        difference_pct: difference,
        notes: [
          `${calls} calls at $${perCall} is ${Math.abs(difference).toFixed(1)}% ${direction} the ` +
            `${category.slug} category median of $${category.priceP50Usd} per call`,
          "total_usd is arithmetic from the snapshot's advertised price, not a quote: it excludes the buyer's gas and any upstream surcharge",
        ],
      },
      price_paid: pricePaid(INTEL402_PRICES.cost, network),
      snapshot: snapshotMeta(),
    });
  });

  /**
   * **What named sources observed about one EVM address, at one pinned Base height (#1277).**
   *
   * The existing payee classifier (`@paystage/policy`) is the whole derivation: labels, observations
   * and disagreements with per-source provenance, and no combined number. The answer is pinned to the
   * newest `block_number` present in the stored snapshot, states its snapshot date, and names every
   * expected source with no row as `unknown` — never as `false`.
   *
   * An address with no stored observations answers 404 before settlement: a paid call must not take
   * money for an empty answer. Rows collected without a pinned height also refuse before settlement;
   * the route will not invent a height. Both are the row's drop-if made mechanical: until the
   * observation layer has pinned, populated snapshots, this route cannot earn.
   */
  routes.post("/v1/intel402/wallet", async (c) => {
    const rawAddress = c.req.query("address");
    if (!rawAddress) {
      return c.json(
        { error: "missing_query", detail: "Pass ?address=<0x-prefixed 40-hex EVM address>.", field: "address", is_retriable: false },
        400,
      );
    }
    const requested = rawAddress.trim();
    if (!EVM_ADDRESS_RE.test(requested.toLowerCase())) {
      return c.json(
        { error: "invalid_query", detail: "`address` must be a 0x-prefixed 40-hex EVM address.", field: "address", is_retriable: false },
        400,
      );
    }
    const address = requested.toLowerCase();
    const store = options.payeeObservationStore;
    if (!store) {
      return c.json(
        {
          error: "payee_storage_not_configured",
          title: "Payee observation storage is not configured",
          detail: `This deployment has nowhere to read observations for ${address}; no payment was settled.`,
          field: "address",
          is_retriable: false,
        },
        503,
      );
    }

    let rows;
    try {
      rows = await store.list(address);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "intel402_wallet_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(
        {
          error: "payee_storage_unavailable",
          title: "Payee observation storage did not answer",
          detail: `The observation store rejected the read for ${address}; no payment was settled.`,
          field: "address",
          is_retriable: true,
        },
        503,
      );
    }

    const heights = rows
      .map((row) => row.block_number)
      .filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0);
    if (rows.length > 0 && heights.length === 0) {
      return c.json(
        {
          error: "observation_not_pinned",
          title: "Stored observations carry no pinned height",
          detail: `Observations for ${address} were collected without a pinned Base height; this route will not invent one and no payment was settled.`,
          field: "address",
          is_retriable: false,
        },
        503,
      );
    }
    if (rows.length === 0) {
      return c.json(
        {
          error: "not_observed",
          title: "No stored observations for this address",
          detail: `No observations are recorded for ${address}; no payment was settled.`,
          field: "address",
          is_retriable: false,
        },
        404,
      );
    }

    const pinnedBlock = Math.max(...heights);
    const pinnedRows = rows.filter((row) => row.block_number === pinnedBlock);
    if (pinnedRows.length === 0) {
      return c.json(
        {
          error: "not_observed",
          title: "No stored observations at the pinned height",
          detail: `No observation row for ${address} matches the pinned height; no payment was settled.`,
          field: "address",
          is_retriable: false,
        },
        404,
      );
    }

    let categories;
    try {
      const observations: PayeeObservation[] = pinnedRows.map((row) => ({
        source: row.source,
        observed_at: row.observed_at,
        field: row.field,
        value: row.value,
      })) as unknown as PayeeObservation[];
      categories = categorise(observations);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "intel402_wallet_corrupt",
          error:
            error instanceof InvalidPayeeObservationError
              ? error.message
              : error instanceof Error
                ? error.message
                : String(error),
        }),
      );
      return c.json(
        {
          error: "payee_store_corrupt",
          title: "A stored observation could not be read",
          detail: `At least one stored row for ${address} is not a valid observation; no payment was settled.`,
          field: "address",
          is_retriable: false,
        },
        503,
      );
    }

    const presentSources = new Set(categories.observations.map((observation) => observation.source));
    const unknown = EXPECTED_OBSERVATION_SOURCES.filter((entry) => !presentSources.has(entry.source)).map(
      (entry) => ({
        source: entry.source,
        fields: [...entry.fields],
        status: "unknown" as const,
        reason: `no observation row exists for this source at Base height ${pinnedBlock}`,
      }),
    );

    const observedTimes = pinnedRows
      .map((row) => row.observed_at)
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .sort();
    const snapshotObservedAt = observedTimes[observedTimes.length - 1] ?? "";
    const snapshotDate = snapshotObservedAt.slice(0, 10);
    const excluded = rows.length - pinnedRows.length;
    const notes = [
      `observations are stored per-source rows pinned to Base height ${pinnedBlock}; this is not a request-time chain read`,
      "this answer lists observations with provenance only and does not combine them into a number or a recommendation",
      "unknown means no observation row exists for that source at this pinned height; a source that did not answer is unknown, never false",
      `snapshot date ${snapshotDate} is the newest observation read date in this pinned snapshot`,
    ];
    if (excluded > 0) {
      notes.push(
        `excluded ${excluded} stored observation row(s) from earlier or unpinned heights; this response is pinned to the newest height ${pinnedBlock}`,
      );
    }
    if (unknown.some((entry) => entry.fields.includes("goplus"))) {
      notes.push(
        "GoPlus writes a row only for a positive flag, so an all-negative GoPlus answer also appears in unknown rather than as a false observation",
      );
    }

    return c.json({
      schema: INTEL402_WALLET_SCHEMA,
      address,
      question: "what was observed about this wallet",
      blockNumber: pinnedBlock,
      chain: "eip155:8453",
      snapshot: {
        observed_at: snapshotObservedAt,
        date: snapshotDate,
        blockNumber: pinnedBlock,
        source: "payee_observations",
      },
      answer: {
        labels: categories.labels,
        observations: categories.observations,
        disagreements: categories.disagreements,
        unknown,
        notes,
      },
      price_paid: pricePaid(INTEL402_PRICES.wallet, network),
    });
  });

  return routes;
}

/**
 * Put the settlement receipt inside the 200 body.
 *
 * The x402 middleware settles **after** the handler returns — that is the only point at which the
 * transaction hash exists — so the handler cannot write `receipt` itself. This middleware is
 * registered before the payment middleware, wraps it, and after settlement reads the same
 * `PAYMENT-RESPONSE` header the buyer receives, then re-serialises the body with the receipt added.
 *
 * It is scoped to `/v1/intel402/` and only touches a 200 that actually carries a settlement: a
 * refusal, a free-tier call (these paths are not in the free tier) and every other route pass
 * through byte-for-byte.
 */
export function intel402ReceiptMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.req.method !== "POST" || !c.req.path.startsWith("/v1/intel402/")) return;
    const response = c.res;
    if (response.status !== 200) return;

    /**
     * **A pass-authorised call has an authorisation receipt, not a settlement one (#667).**
     *
     * The pass is a limit above the x402 rail, so no money moves and there is no
     * `PAYMENT-RESPONSE` to decode. The receipt still has to answer the two questions
     * the row asks: which pass authorised this call, and under what cap. It deliberately
     * has no `tx` field — inventing one would claim a settlement that did not happen.
     */
    const pass = (c.get("intel402Pass" as never) as PassAuthorisation | undefined) ?? undefined;
    if (pass) {
      let body: unknown;
      try {
        body = await response.clone().json();
      } catch {
        return;
      }
      if (body === null || typeof body !== "object" || Array.isArray(body) || "receipt" in body) return;
      const receipt = {
        authorisation: "vouchguard_pass",
        pass_id: pass.passId,
        per_purchase_cap_usdc: pass.capUsdc,
        amount_usdc: pass.amountUsdc,
        merchant: pass.merchant,
        // #1904: the 402 quote this authorisation faced (amount, payee, resource, network).
        quote: pass.quote,
        authorised_at: new Date().toISOString(),
      };
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      c.res = new Response(JSON.stringify({ ...(body as Record<string, unknown>), receipt }), {
        status: 200,
        headers,
      });
      return;
    }

    const settlement = decodeSettlement(response.headers.get("payment-response"));
    const tx = settlement?.transaction ?? settlement?.txHash;
    if (!tx) return;
    let body: unknown;
    try {
      body = await response.clone().json();
    } catch {
      return;
    }
    if (body === null || typeof body !== "object" || Array.isArray(body) || "receipt" in body) return;
    const receipt: Record<string, string> = {
      tx,
      settled_at: new Date().toISOString(),
      network: settlement?.network ?? "eip155:8453",
    };
    if (settlement?.payer) receipt.payer = settlement.payer;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    c.res = new Response(JSON.stringify({ ...(body as Record<string, unknown>), receipt }), {
      status: 200,
      headers,
    });
  };
}

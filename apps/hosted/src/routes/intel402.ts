import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";

import {
  consumeIntel402AssayCall,
  consumeIntel402FreeCall,
  secondsUntilFreeTierReset,
} from "../free-tier.js";
import { resolveAssayTarget, runAssay } from "../intel402-assay.js";
import { decodeSettlement } from "../settlement.js";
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
 * `api.paystage.xyz/v1/intel402/*` — the three intelligence routes intel402.xyz prices
 * (2¢ seller, 3¢ category, 1¢ cost).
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
} as const;

const MAX_CALLS = 1_000_000;

interface Intel402Options {
  /** eip155:8453 in production; the test harness runs eip155:84532. */
  network?: string;
  /** Test seam for the free self-assay's single outbound probe (#1308). Defaults to the platform fetch. */
  assayFetch?: typeof fetch;
  /** Test seam for the assay timeout; production uses INTEL402_ASSAY_TIMEOUT_MS. */
  assayTimeoutMs?: number;
  /** Test seam for the assay clock. */
  assayNow?: () => number;
}

function pricePaid(amountAtomic: string, network: string) {
  return { amount_atomic: amountAtomic, network, asset: "USDC" };
}

function unknownProblem(field: string, detail: string) {
  return {
    error: "not_in_snapshot",
    title: "Not in the checked-sellers snapshot",
    detail,
    field,
    is_retriable: false,
    snapshot: { verified_on: SNAPSHOT.verifiedOn, generated_at: SNAPSHOT.generatedAt },
  };
}

/** A percentage with one decimal, negative when the seller is cheaper than its category. */
function percentDifference(value: number, reference: number): number {
  return Math.round(((value - reference) / reference) * 1000) / 10;
}

function comparisonNote(seller: Seller, category: CategoryStats): string | null {
  if (category.priceP50Usd <= 0) return null;
  const ratio = seller.minPriceUsd / category.priceP50Usd;
  if (ratio <= 2 && ratio >= 0.5) return null;
  return `price is ${ratio.toFixed(1)}x the ${category.slug} category median of $${category.priceP50Usd} per call`;
}

function sellerAnswer(seller: Seller) {
  /**
   * **Payability, not presence (#610).** 11 of 12 EIP-8004 registrations name the standard and only 2 state a payout address — a registration asserts that a
   * seller exists, not that it can be paid. What this route can prove is narrower: on the verified date, did a probed endpoint answer a valid x402 challenge?
   *
   * `true`/`false` only when the probe measured it; otherwise the field is omitted and `notes` says unknown. The spec allows no nulls, and an unmeasured seller
   * must not be answered as `payable: false` — that is the difference between "cannot be paid" and "we did not look".
   */
  const probed = typeof seller.challengeCorrect === "boolean";
  const payable = probed ? seller.challengeCorrect === true && (seller.endpointsCorrect ?? 0) > 0 : null;
  const slug = seller.categories[0] ?? "other";
  const category = findCategory(slug);
  const notes: string[] = [
    `live reflects the checked-sellers probe on ${seller.lastVerifiedOn}, not a request-time check`,
    "unknown: no uptime observation in the snapshot",
    "unknown: no response-time observation in the snapshot",
    "unknown: no display name observed in the snapshot",
  ];

  if (seller.demand) {
    notes.push(
      `settlement_7d.income_usd is x402scan's recipient-level valueUsd captured ${seller.demand.capturedOn}; ` +
        "it is not this host's call count and may include other resources paid to the same address",
    );
  } else {
    notes.push("unknown: no settlement observed");
  }
  if (payable === null) notes.push("unknown: the probe did not record whether a challenge was answered");
  if (seller.categories.length > 1) {
    notes.push(`multi-category seller: ${seller.categories.join(", ")}; category block uses ${slug}`);
  }
  if (category) {
    const comparison = comparisonNote(seller, category);
    if (comparison) notes.push(comparison);
  }

  /**
   * **Payability, not presence (#610).** 11 of 12 EIP-8004 registrations name the standard and only 2 state a payout address — a registration asserts that a
   * seller exists, not that it can be paid. What this route can prove is narrower: on the verified date a probed endpoint answered a **valid x402 challenge**.
   *
   * `true`/`false` only when the probe measured it; otherwise the field is omitted and `notes` says unknown — the spec allows no nulls, and an unmeasured seller
   * must not be answered as `payable: false`.
   */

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
    live: true,
    verified_by: seller.verifiedSource,
    last_verified: seller.lastVerifiedOn,
    price_usd: { min: seller.minPriceUsd, unit: "per call" },
    ...(seller.demand ? { settlement_7d: { income_usd: seller.demand.valueUsd } } : {}),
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
    `prices are each seller's lowest advertised price in the ${SNAPSHOT.verifiedOn} snapshot`,
    "unknown: share_answering — this snapshot lists only sellers that answered a payment challenge, " +
      "so a share would describe the filter, not the category",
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
      price_usd: seller.minPriceUsd,
      routes: seller.routes,
      attributed_payments: seller.demand?.payments ?? 0,
      attributed_value_usd: seller.demand?.valueUsd ?? 0,
      captured_on: seller.demand?.capturedOn ?? SNAPSHOT.verifiedOn,
    })),
    notes,
  };
}


/**
 * The free preview (#intel402-free, operator 2026-12-03).
 *
 * `INTEL402_FREE_MODE=1` answers the three routes **without a 402** and without the payment middleware being consulted, capped at
 * `INTEL402_FREE_DAILY_LIMIT` calls per IP per day. It is a flag rather than a deletion because "free for now" has an end date, and reconstructing a
 * paywall is worse than flipping a switch back.
 *
 * Three things a free answer must do to stay sellable later, all of them here: it is **labelled** (`x-intel402-mode: free` on the response *and*
 * `free_preview` in the body), it is **metered** (a 429 that names the cap and the reset), and it is **logged** (the same telemetry path a paid call
 * takes, so turning the flag off does not also lose the record of what demand looked like).
 *
 * **Logging is the #921 fix.** This middleware used to label and meter without writing an `events` row, while the paid `/seller` handler wrote one
 * with `demand_host`. That made the free path — the one most callers use — the one path whose demand was invisible. The row is written here only when
 * the route produced a preview: a 429 cap refusal, a 400 or a 404 is not demand and never reaches the writer.
 */
export function intel402FreeMiddleware(options: { enabled: boolean; network?: string }): MiddlewareHandler {
  const network = options.network ?? "eip155:8453";
  return async (c, next) => {
    if (!options.enabled) return next();
    /**
     * The free self-assay (#1308) is not the three-route preview: it has its own stated limit and its own
     * label, and it must stay free whether the preview switch is on or off. Passing it through here keeps
     * one probe from spending the certificate preview's twenty calls, and keeps `free_preview` off its body.
     */
    if (c.req.path === "/v1/intel402/assay") return next();

    const call = consumeIntel402FreeCall(c.req.raw);
    if (!call.allowed) {
      const resetsInSeconds = secondsUntilFreeTierReset();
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
     */
    c.set("intel402Free", true);

    await next();

    c.header("x-intel402-mode", "free");
    c.header("x-intel402-cap", String(call.limit));
    c.header("x-intel402-remaining", String(call.remaining));

    /** Before the body is patched, because a non-JSON answer still came from a request that named a host. */
    recordFreePreviewDemand(c, network);

    /**
     * The body says it too. A free answer that is byte-identical to a paid one makes the paid one unsellable the day the flag flips back, and a header
     * is easy for a client to drop. Only JSON is touched, and only by adding a field — nothing the paid shape promises is removed.
     */
    const res = c.res;
    if (!res.headers.get("content-type")?.includes("application/json")) return;
    try {
      const body = await res.clone().json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const patched = {
          ...body,
          free_preview: {
            mode: "free",
            note: "free preview; the paid route returns the same answer with a receipt",
            limit_per_day: call.limit,
            remaining_today: call.remaining,
          },
        };
        c.res = new Response(JSON.stringify(patched), { status: res.status, headers: res.headers });
      }
    } catch {
      /* a body that is not JSON is left exactly as the handler wrote it */
    }
  };

}

/**
 * Write the free path's demand row the way the paid `/seller` handler does (#662, #921).
 *
 * **Same derivation, not a second one:** the host is normalised with `normaliseHost` and resolved with `findSeller`, exactly the two calls the paid
 * handler makes, so the row carries the snapshot's spelling of the host rather than whatever the caller typed. Only a 2xx answer is recorded — a cap
 * refusal is a 429 and never reaches this function, and a missing/invalid/unknown host answers 400/404, which is a failed lookup rather than demand.
 *
 * The free middleware also wraps `/v1/intel402/category` and `/v1/intel402/cost`. Category targets no host, and cost is a GET price quote with no paid
 * logging counterpart, so neither writes a demand row here; `/seller` is the route whose paid twin sets `demand_host`.
 */
function recordFreePreviewDemand(c: Context, network: string): void {
  if (c.req.path !== "/v1/intel402/seller") return;
  const status = c.res.status;
  if (status < 200 || status >= 300) return;

  const raw = c.req.query("host");
  if (!raw) return;
  const normalised = normaliseHost(raw);
  const seller = normalised ? findSeller(normalised) : null;
  if (!seller) return;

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
        decision: "answered",
        network,
        source: sourceFromHeaders({ header: (n: string) => c.req.header(n) }),
        reason_codes: [],
        channel: null,
        demand_host: seller.host,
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
   * **The free self-assay (#1308).**
   *
   * Probe your own endpoint, or a chosen host or URL, against the v2 challenge before paying for a
   * certificate. One unpaid request to the target, one observation back: did it answer 402, which x402
   * dialect, and the price band it advertised. No payment is sent, nothing is read from the seller
   * snapshot, and the response carries no `price_paid` or `receipt` — this is deliberately not a
   * certificate. The paid `/seller` certificate is unchanged at $0.02.
   *
   * It is metered in its own bucket (`intel402-assay`, INTEL402_ASSAY_DAILY_LIMIT per IP per day) and
   * is not in the x402 price table, so it is free whether the preview switch is on or off. The bucket is
   * consumed only after a valid target is resolved, so a typo or a blocked private address spends none.
   */
  routes.post("/v1/intel402/assay", async (c) => {
    const rawUrl = c.req.query("url");
    const rawHost = c.req.query("host");
    const rawMethod = c.req.query("method");
    let input: { url?: string; host?: string; method?: string } = {
      ...(rawUrl ? { url: rawUrl } : {}),
      ...(rawHost ? { host: rawHost } : {}),
      ...(rawMethod ? { method: rawMethod } : {}),
    };

    /** A POST body is accepted too, because the row says "POST a host (or a URL)"; the query string stays primary. */
    if (!rawUrl && !rawHost) {
      try {
        const parsed = (await c.req.raw.clone().json()) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const body = parsed as Record<string, unknown>;
          input = {
            ...(typeof body.url === "string" ? { url: body.url } : {}),
            ...(typeof body.host === "string" ? { host: body.host } : {}),
            ...(typeof body.method === "string" ? { method: body.method } : typeof rawMethod === "string" ? { method: rawMethod } : {}),
          };
        }
      } catch {
        /* no JSON body: the missing-query error below names what to send */
      }
    }

    const resolved = resolveAssayTarget(input);
    if (!resolved.ok) {
      return c.json(
        {
          error: resolved.problem.error,
          detail: resolved.problem.detail,
          field: resolved.problem.field,
          is_retriable: false,
        },
        400,
      );
    }

    const call = consumeIntel402AssayCall(c.req.raw);
    const resetsInSeconds = secondsUntilFreeTierReset();
    c.header("x-intel402-assay", "free");
    c.header("x-intel402-assay-limit", String(call.limit));
    c.header("cache-control", "no-store");
    if (!call.allowed) {
      c.header("x-intel402-assay-remaining", "0");
      c.header("retry-after", String(resetsInSeconds));
      return c.json(
        {
          error: "assay_cap",
          detail: `The free self-assay allows ${call.limit} probes per IP per day. The paid certificate route has no daily cap.`,
          limit_per_day: call.limit,
          resets_in_seconds: resetsInSeconds,
          is_retriable: true,
          free_assay: true,
        },
        429,
      );
    }
    c.header("x-intel402-assay-remaining", String(call.remaining));

    const observation = await runAssay(resolved.target, {
      ...(options.assayFetch ? { fetchImpl: options.assayFetch } : {}),
      ...(options.assayTimeoutMs !== undefined ? { timeoutMs: options.assayTimeoutMs } : {}),
      ...(options.assayNow ? { now: options.assayNow } : {}),
    });

    return c.json({
      question: "what does this endpoint answer",
      target: observation.target,
      answer: observation.answer,
      free_assay: {
        free: true,
        read_only: true,
        certificate: false,
        note: "free probe; the dated certificate is the separate paid /v1/intel402/seller route at $0.02",
      },
      rate_limit: {
        limit_per_day: call.limit,
        remaining_today: call.remaining,
        resets_in_seconds: resetsInSeconds,
        scope: "per IP per instance; resets 00:00 UTC",
      },
      notes: observation.notes,
    });
  });

  /**
   * POST, per the contract. A GET is not a cheaper way to read the answer — the x402 gate only
   * prices the methods in its route table, so a GET that reached the handler would be a free
   * read. It 404s instead.
   */
  routes.post("/v1/intel402/seller", (c) => {
    const raw = c.req.query("host");
    if (!raw) {
      return c.json(
        { error: "missing_query", detail: "Pass ?host=<seller host>.", field: "host", is_retriable: false },
        400,
      );
    }
    const host = normaliseHost(raw);
    if (!host) {
      return c.json(
        { error: "invalid_query", detail: "`host` must be a DNS name, with or without a scheme.", field: "host", is_retriable: false },
        400,
      );
    }
    const seller = findSeller(host);
    if (!seller) {
      return c.json(
        unknownProblem("host", `${host} is not in the ${SNAPSHOT.verifiedOn} checked-sellers snapshot; no payment was settled.`),
        404,
      );
    }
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
      verified: {
        in_snapshot: true,
        snapshot_verified_on: SNAPSHOT.verifiedOn,
        means: "this host was in the checked-sellers snapshot; it is not a promise that the seller is reachable or solvent",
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
          ...unknownProblem("c", `Category "${slug}" is not in the ${SNAPSHOT.verifiedOn} checked-sellers snapshot; no payment was settled.`),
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
    const row = findResource(host, rawResource, method);
    if (!row) {
      const methods = resourceMethods(host, rawResource);
      return c.json(
        {
          error: "not_in_snapshot",
          title: "Request not in the checked-sellers snapshot",
          detail:
            methods.length > 0 && method
              ? `${method} is not a method the snapshot priced for this resource; it priced ${methods.join(", ")}. No quote was produced.`
              : `${host} has no priced snapshot row for ${rawResource}. No quote was produced.`,
          field: methods.length > 0 && method ? "method" : "resource",
          ...(methods.length > 0 ? { available_methods: methods } : {}),
          is_retriable: false,
          snapshot: { verified_on: SNAPSHOT.verifiedOn, generated_at: SNAPSHOT.generatedAt },
        },
        404,
      );
    }
    const seller = findSeller(host);
    const notes = [
      `price is the snapshot row's advertised amount, verified ${row.lastVerifiedOn}; it is not a request-time probe`,
      "excludes the buyer's gas and any upstream surcharge the seller adds",
      "free to read: this quote is not a paid call and carries no settlement receipt",
    ];
    if (seller && row.priceUsd !== seller.minPriceUsd) {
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
        unknownProblem("host", `${host} is not in the ${SNAPSHOT.verifiedOn} checked-sellers snapshot; no payment was settled.`),
        404,
      );
    }
    const category = findCategory(seller.categories[0] ?? "other");
    if (!category || category.priceP50Usd <= 0) {
      return c.json(
        unknownProblem("host", `${host} has no category price to compare against; no payment was settled.`),
        404,
      );
    }
    const total = roundUsd(seller.minPriceUsd * calls);
    const difference = percentDifference(seller.minPriceUsd, category.priceP50Usd);
    const direction = difference < 0 ? "below" : "above";
    return c.json({
      host: seller.host,
      calls,
      question: `what will ${calls} calls cost`,
      answer: {
        total_usd: total,
        per_call_usd: seller.minPriceUsd,
        category_median_usd: category.priceP50Usd,
        difference_pct: difference,
        notes: [
          `${calls} calls at $${seller.minPriceUsd} is ${Math.abs(difference).toFixed(1)}% ${direction} the ` +
            `${category.slug} category median of $${category.priceP50Usd} per call`,
          "total_usd is arithmetic from the snapshot's advertised price, not a quote: it excludes the buyer's gas and any upstream surcharge",
        ],
      },
      price_paid: pricePaid(INTEL402_PRICES.cost, network),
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

import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { decodeSettlement } from "../settlement.js";
import type { PassAuthorisation } from "../pass-authorisation.js";
import { recordEvent, sourceFromHeaders } from "../telemetry.js";
import {
  SNAPSHOT,
  categorySlugs,
  findCategory,
  findSeller,
  normaliseHost,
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
      ? { slug: category.slug, sellers: category.sellers, price_p50_usd: category.priceP50Usd }
      : { slug, sellers: 1 },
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

export function createIntel402Routes(options: Intel402Options = {}): Hono {
  const network = options.network ?? "eip155:8453";
  const routes = new Hono();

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
     * **Demand is recorded here, and only when it names a host (#662).**
     *
     * A caller that pays to ask "what is this seller" about a host we have not verified is the warmest lead the product can produce: an agent looked for it and found
     * nothing. It records a hostname the caller typed — no person, no IP, no user agent — and it is written with `waitUntil` so the write outlives the response; the
     * missing `waitUntil` is why `x402_guard` rows were silently absent for a month (measured 2026-11-25).
     */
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

    return c.json({
      host: seller.host,
      question: "what is this seller",
      answer: sellerAnswer(seller),
      price_paid: pricePaid(INTEL402_PRICES.seller, network),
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

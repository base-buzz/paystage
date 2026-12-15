/**
 * The settlement-cost floor, published beside every sub-cent price (#945).
 *
 * The figure is **third-party**: PayAI's facilitator charges per payment settled, and its Base rate was
 * 1.24 credits = **$0.00124** when R24 read the endpoint on 2026-12-07. The provider refreshes the rate
 * daily (`quote` below says so), so this is a **dated observation, not a live rate** — it is kept as
 * read, never re-derived, and never converted to another chain. Base is the only chain measured here;
 * every other chain is "not measured".
 *
 * Rule 28 wants the URL, the exact sentence and the read date beside the number, and a check that fails
 * when they drift. `settlement-cost.source.json` holds the R24 excerpt the constant is asserted against;
 * `tests/settlement-cost.test.ts` fails if the quote, URL, date or figure stops matching it.
 *
 * #1196: the read date is also printed **in the note beside every sub-cent price**, not only in the
 * provenance line at the foot of the page. `scripts/check-settlement-cost.mjs` fails any rendered page
 * that quotes a settlement figure without either this dated module or its own dated observation.
 */
import { formatPrice } from "./directory";

export interface SettlementCost {
  /** USD charged by the facilitator per settled payment on Base, as read on `readOn`. */
  usdPerPayment: number;
  /** The price at which the fixed fee consumes the whole payment: the fee itself (R24). */
  breakevenUsd: number;
  /** The only chain this constant was measured on. Other chains are not measured. */
  chain: string;
  /** The provider's prose page — where `quote` was read. */
  sourceUrl: string;
  /** The provider's live JSON — where the per-chain rate was read. */
  rateSourceUrl: string;
  /** Verbatim provider sentence establishing that the rate is per payment and refreshed daily. */
  quote: string;
  /** Verbatim R24 line recording the Base rate read from the JSON. */
  rateLine: string;
  /** The date the provider's page and endpoint were read (R24). Not a local-time conversion. */
  readOn: string;
}

export const SETTLEMENT_COST: SettlementCost = {
  usdPerPayment: 0.00124,
  breakevenUsd: 0.0012,
  chain: "Base",
  sourceUrl: "https://facilitator.payai.network/pricing.md",
  rateSourceUrl: "https://facilitator.payai.network/pricing",
  quote:
    "Each payment costs its network's rate in credits: the network's gas cost plus a margin, refreshed daily. Testnets are free.",
  rateLine: "Base (eip155:8453): exact/eip3009, 1.24 credits = $0.00124 per payment",
  readOn: "2026-12-07",
};

/** "Sub-cent" is strict: $0.01 itself is a cent, and the fee is not appended above it. */
export const SETTLEMENT_COST_THRESHOLD_USD = 0.01;

/** USD with enough decimals to name $0.00124 without rounding it to a tenth of a cent. */
function usdExact(value: number): string {
  return `$${value.toFixed(5).replace(/0+$/, "").replace(/\.$/, "")}`;
}

/**
 * The figure alone, exact — for a sentence that carries its own source and read date (#1196).
 *
 * Pages should prefer `settlementCostNote`/`withSettlementCost`; this exists so a page that already
 * prints the provider and the date can interpolate the number instead of typing it a second time.
 */
export function settlementCostUsdLabel(): string {
  return usdExact(SETTLEMENT_COST.usdPerPayment);
}

/** True for a positive price below one cent — the band where the fixed settlement fee is material. */
export function isSubCentPrice(priceUsd: number | null | undefined): boolean {
  return typeof priceUsd === "number" && Number.isFinite(priceUsd) && priceUsd > 0 && priceUsd < SETTLEMENT_COST_THRESHOLD_USD;
}

/**
 * `settles for $0.00124 on Base (breakeven $0.0012, read 2026-12-07)` for a sub-cent price, `null`
 * otherwise. The read date travels **with the figure**, not only in the footnote at the bottom of the
 * page: a price band on a share card or in a table cell has to be a dated observation on its own (#1196).
 *
 * The note is **beside** the price, never instead of it: callers keep the price they already render and append this.
 */
export function settlementCostNote(priceUsd: number | null | undefined): string | null {
  if (!isSubCentPrice(priceUsd)) return null;
  return `settles for ${usdExact(SETTLEMENT_COST.usdPerPayment)} on ${SETTLEMENT_COST.chain} (breakeven ${usdExact(
    SETTLEMENT_COST.breakevenUsd,
  )}, read ${SETTLEMENT_COST.readOn})`;
}

/** Append the settlement cost to a rendered price label when the price is sub-cent; leave it untouched otherwise. */
export function withSettlementCost(label: string, priceUsd: number | null | undefined): string {
  const note = settlementCostNote(priceUsd);
  return note === null ? label : `${label} · ${note}`;
}

/** `$0.0010 · settles for $0.00124 on Base (breakeven $0.0012)` — a sub-cent price that carries its fee floor. */
export function formatPriceWithSettlement(priceUsd: number): string {
  return withSettlementCost(formatPrice(priceUsd), priceUsd);
}

/** `$0.005 · settles for ...` from a numeric price, keeping the source's own decimal precision. */
export function usdLabelWithSettlement(value: number | null | undefined): string {
  return value === null || value === undefined ? "not recorded" : withSettlementCost(`$${value}`, value);
}

/**
 * The provider's own quoted decimal string, kept exact, with the fee note appended when it is sub-cent.
 * `$0.000008` keeps its six decimals from the source; a reformat would publish a different quote.
 */
export function priceLabelWithSettlement(record: { priceUsd: number; priceUsdText: string }): string {
  return withSettlementCost(record.priceUsdText, record.priceUsd);
}

/** The provenance line the surfaces print beside the fee: provider, URL, quote and read date, in one sentence. */
export function settlementCostSourceLine(): string {
  return (
    `Settlement cost: ${usdExact(SETTLEMENT_COST.usdPerPayment)} per payment on ${SETTLEMENT_COST.chain} ` +
    `(breakeven ${usdExact(SETTLEMENT_COST.breakevenUsd)}) — PayAI facilitator, ${SETTLEMENT_COST.sourceUrl}, ` +
    `read ${SETTLEMENT_COST.readOn}: “${SETTLEMENT_COST.quote}” The Base rate is the provider's published JSON ` +
    `(${SETTLEMENT_COST.rateSourceUrl}) for eip155:8453, read at the same time; the provider refreshes it daily, ` +
    `so this is a dated observation. Other chains are not measured here.`
  );
}

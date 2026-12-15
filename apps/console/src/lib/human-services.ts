import inputs from "./human-services.json";
import { SETTLEMENT_COST } from "./settlement-cost";

/**
 * The three per-call services on `/pricing` (#965).
 *
 * The row asked for the three cheapest per-call services we can resell, each with the third party's
 * price, our resale price and the margin, sourced the way rule 28 requires. Three things can go wrong
 * on a page like that, and this module exists to make each one impossible to render:
 *
 *  1. **a typed margin** — a dollar figure written in JSX that stops following the cost it came from.
 *     Every margin here is `our price − third-party price − settlement`, derived at render time.
 *  2. **a price without provenance** — a number whose URL, exact sentence or read date is missing.
 *     `gapsFor()` names each missing piece and `assertHumanServices()` throws at build time, so an
 *     incomplete row cannot ship; the test renders the page and re-checks the same gaps.
 *  3. **a margin on a service we may not resell** — PACER and Docket Alarm both forbid the resale this
 *     product would need, so their row is `not-resellable` with the quoted reason and **no margin at
 *     all**. A zero cost is not a licence, and a computed margin there would be the fake the row forbids.
 *
 * The settlement cost is not a constant of this page: it is #945's dated third-party observation
 * (`SETTLEMENT_COST`, PayAI, read 2026-12-07), imported so the net margin moves with the fee rather
 * than with a copy of it.
 */

export const RESEARCH_ID = inputs.researchId;
export const READ_ON = inputs.readOn;
export const UNIT_NOTE = inputs.unitNote;

export interface ThirdPartyPrice {
  name: string;
  /** USD as read from the source. Zero means the source published no charge, never "unknown". */
  priceUsd: number;
  priceText: string;
  url: string;
  quote: string;
  readOn: string;
  note?: string;
}

export interface OurPrice {
  priceLowUsd: number;
  priceHighUsd: number;
  priceText: string;
  /** The committed artefact the price comes from — our own, so it needs a path rather than a URL. */
  source: string;
  quote: string;
  readOn: string;
  status: string;
}

export interface ResaleBasis {
  status: string;
  basis?: string;
  reason?: string;
  url: string;
  quote: string;
  readOn: string;
  secondUrl?: string;
  secondQuote?: string;
  secondReadOn?: string;
}

export interface ServiceRow {
  id: string;
  name: string;
  provider: string;
  unit: string;
  thirdParty: ThirdPartyPrice[];
  /** `null` when we publish no price for the service: a margin would have no minuend. */
  our: OurPrice | null;
  resale: ResaleBasis;
}

export const SERVICES: ServiceRow[] = inputs.services as ServiceRow[];

export type ResaleStatus = "resellable" | "not-resellable";

/** Anything that is not the exact word is not a resale right; it reads as `not-resellable`. */
export function resaleStatus(row: ServiceRow): ResaleStatus {
  return row.resale?.status === "resellable" ? "resellable" : "not-resellable";
}

export interface MarginLine {
  /** Our price on this line. A band produces one line per end. */
  ourUsd: number;
  thirdPartyUsd: number;
  /** `our price − third-party price`, before settlement. */
  grossUsd: number;
  settlementUsd: number;
  /** `gross − settlement`. The number the page publishes. */
  netUsd: number;
  /** Net margin as a percentage of our price, not of the cost. */
  percent: number;
}

/** Every priced line for a resellable row; empty for a row with no resale basis. */
export function marginsFor(row: ServiceRow): MarginLine[] {
  if (resaleStatus(row) !== "resellable" || row.our === null) return [];
  const settlementUsd = SETTLEMENT_COST.usdPerPayment;
  const ours = [row.our.priceLowUsd, row.our.priceHighUsd].filter((value, index, all) => all.indexOf(value) === index);
  return row.thirdParty.flatMap((thirdParty) =>
    ours.map((ourUsd) => {
      const grossUsd = ourUsd - thirdParty.priceUsd;
      const netUsd = grossUsd - settlementUsd;
      return {
        ourUsd,
        thirdPartyUsd: thirdParty.priceUsd,
        grossUsd,
        settlementUsd,
        netUsd,
        percent: (netUsd / ourUsd) * 100,
      };
    }),
  );
}

/** `$0.05`, `$0.00124`, or a fraction of a cent — exact, no rounding to cents where the fee is smaller than one. */
export function money(value: number): string {
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) < 1e-9) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(5).replace(/0+$/, "")}`;
}

export function signedMoney(value: number): string {
  return `${value < 0 ? "−" : "+"}${money(Math.abs(value))}`;
}

export function percent(value: number, digits = 1): string {
  return `${Number(value.toFixed(digits))}%`;
}

export function signedPercent(value: number, digits = 1): string {
  return `${value < 0 ? "−" : "+"}${percent(Math.abs(value), digits)}`;
}

/** `+$0.00 (+0.0%)` — a margin cell always carries both the dollar and the share of our price. */
export function marginLabel(line: MarginLine): string {
  return `${signedMoney(line.netUsd)} (${signedPercent(line.percent)})`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

/**
 * What the row is missing before it may be published. Empty means complete.
 *
 * This is the rule-28 check expressed as data rather than prose: a third-party price without its URL,
 * exact sentence and read date is incomplete, and so is a margin without a cost.
 */
export function gapsFor(row: ServiceRow): string[] {
  const gaps: string[] = [];
  if (!row.name?.trim()) gaps.push("no service name");
  if (!row.provider?.trim()) gaps.push("no provider");
  if (!row.unit?.trim()) gaps.push("no unit");

  if (!Array.isArray(row.thirdParty) || row.thirdParty.length === 0) {
    gaps.push("no third-party price");
  } else {
    for (const [index, price] of row.thirdParty.entries()) {
      const label = price?.name?.trim() ? price.name : `third party #${index + 1}`;
      if (!price?.name?.trim()) gaps.push(`${label}: no name`);
      if (typeof price?.priceUsd !== "number" || !Number.isFinite(price.priceUsd) || price.priceUsd < 0) {
        gaps.push(`${label}: no price`);
      }
      if (!price?.priceText?.trim()) gaps.push(`${label}: no price text`);
      if (!price?.url?.trim() || !HTTP.test(price.url)) gaps.push(`${label}: no source URL`);
      if (!price?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
      if (!price?.readOn?.trim() || !ISO_DATE.test(price.readOn)) gaps.push(`${label}: no read date`);
    }
  }

  const resale = row.resale;
  const hasPaidThirdParty = Array.isArray(row.thirdParty) && row.thirdParty.some((price) => (price?.priceUsd ?? 0) > 0);
  if (hasPaidThirdParty && !resale) gaps.push("third-party price above zero without a resale basis");
  if (!resale?.url?.trim() || !HTTP.test(resale.url)) gaps.push("resale: no source URL");
  if (!resale?.quote?.trim()) gaps.push("resale: no quoted sentence");
  if (!resale?.readOn?.trim() || !ISO_DATE.test(resale.readOn)) gaps.push("resale: no read date");
  if (resale?.secondQuote || resale?.secondUrl || resale?.secondReadOn) {
    if (!resale.secondUrl?.trim() || !HTTP.test(resale.secondUrl)) gaps.push("resale: second source URL missing");
    if (!resale.secondQuote?.trim()) gaps.push("resale: second quoted sentence missing");
    if (!resale.secondReadOn?.trim() || !ISO_DATE.test(resale.secondReadOn)) gaps.push("resale: second read date missing");
  }

  if (resaleStatus(row) === "not-resellable") {
    if (!resale?.reason?.trim()) gaps.push("not-resellable: no reason");
    if (row.our !== null) gaps.push("not-resellable: a resale price is present");
    if (marginsFor(row).length > 0) gaps.push("not-resellable: a margin was computed");
    return gaps;
  }

  if (!resale?.basis?.trim()) gaps.push("resale: no basis");
  if (hasPaidThirdParty && !resale?.basis?.trim()) gaps.push("third-party price above zero without a resale basis");
  if (row.our === null) {
    gaps.push("resellable: no our price");
    return gaps;
  }
  if (!(row.our.priceLowUsd > 0) || !Number.isFinite(row.our.priceLowUsd)) gaps.push("our price: no low price");
  if (!(row.our.priceHighUsd >= row.our.priceLowUsd)) gaps.push("our price: high price below low price");
  if (!row.our.priceText?.trim()) gaps.push("our price: no price text");
  if (!row.our.source?.trim()) gaps.push("our price: no committed source");
  if (!row.our.quote?.trim()) gaps.push("our price: no quoted sentence");
  if (!row.our.readOn?.trim() || !ISO_DATE.test(row.our.readOn)) gaps.push("our price: no read date");
  if (marginsFor(row).length === 0) gaps.push("resellable: no margin");
  return gaps;
}

/** Build-time gate: an incomplete row stops the page rather than publishing a number nobody can check. */
export function assertHumanServices(rows: ServiceRow[] = SERVICES): void {
  const problems = rows.flatMap((row) => gapsFor(row).map((gap) => `${row.id}: ${gap}`));
  if (problems.length > 0) {
    throw new Error(`human-services: incomplete pricing row — ${problems.join("; ")}`);
  }
}

export const PRICED_SERVICES = SERVICES.filter((row) => resaleStatus(row) === "resellable");
export const NOT_RESELLABLE = SERVICES.filter((row) => resaleStatus(row) === "not-resellable");

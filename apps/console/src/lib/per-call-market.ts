import inputs from "./per-call-market.json";

/**
 * R371 (#1250) — the measured per-call market on `/pricing`, beside the human-services catalogue.
 *
 * The page states a band taken from a JSON file, never typed into JSX: SMS, lookup, address and
 * credit prices, each with the vendor, the price, the URL it was read from and the date. Beside it
 * sits the resale wall — the quoted vendor terms that say the call may not be sold on its own.
 *
 * `gapsFor()` is the gate. It refuses a benchmark missing its source URL, exact quoted sentence or
 * read date, and refuses a row that carries a third-party price above zero without a resale basis
 * (a quoted prohibition or a stated resale right). Without that second check a market block would
 * become a catalogue of prices we have no right to resell, which is exactly what #1250 forbids.
 */

export interface MarketResale {
  status: string;
  term: string;
  reason?: string;
  basis?: string;
  url: string;
  quote: string;
  readOn: string;
}

export interface MarketBenchmark {
  id: string;
  category: string;
  vendor: string;
  unit: string;
  /** USD as read from the vendor's page. Zero means the page published no charge. */
  priceUsd: number;
  /** The top of a band, where the vendor publishes tiers. Absent means a single price. */
  priceHighUsd?: number;
  priceText: string;
  url: string;
  quote: string;
  secondQuote?: string;
  readOn: string;
  note?: string;
  resale: MarketResale;
}

export interface ResaleWallTerm {
  id: string;
  vendor: string;
  term: string;
  status: string;
  url: string;
  quote: string;
  secondQuote?: string;
  readOn: string;
  reason?: string;
}

export interface ResaleWall {
  sentence: string;
  terms: ResaleWallTerm[];
}

export const RESEARCH_ID = inputs.researchId;
export const READ_ON = inputs.readOn;
export const HEADLINE = inputs.headline;
export const BAND_NOTE = inputs.bandNote;
export const BENCHMARKS: MarketBenchmark[] = inputs.benchmarks as MarketBenchmark[];
export const RESALE_WALL: ResaleWall = inputs.resaleWall as ResaleWall;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

/** The rule-28 gaps in one quoted term. Empty means the term may be published. */
export function gapsForTerm(term: ResaleWallTerm | MarketResale): string[] {
  const gaps: string[] = [];
  const label = term && "term" in term && term.term?.trim() ? term.term : "resale term";
  if (!term?.status?.trim()) gaps.push(`${label}: no status`);
  if (!term?.url?.trim() || !HTTP.test(term.url)) gaps.push(`${label}: no source URL`);
  if (!term?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
  if (!term?.readOn?.trim() || !ISO_DATE.test(term.readOn)) gaps.push(`${label}: no read date`);
  if (term?.status === "resellable" && !("basis" in term && term.basis?.trim())) {
    gaps.push(`${label}: no resale basis`);
  }
  if (term?.status !== "resellable" && !("reason" in term && term.reason?.trim())) {
    gaps.push(`${label}: no reason`);
  }
  return gaps;
}

/**
 * What a benchmark row is missing before it may be published. Empty means complete.
 *
 * A row whose third-party price is above zero must name a resale basis: either the quoted
 * prohibition (with its URL, sentence and date) or a stated resale right. A zero price may be
 * published without a paid resale question, but it still needs its source and date.
 */
export function gapsFor(row: MarketBenchmark): string[] {
  const gaps: string[] = [];
  const label = row?.id?.trim() || row?.vendor?.trim() || "benchmark";
  if (!row?.category?.trim()) gaps.push(`${label}: no category`);
  if (!row?.vendor?.trim()) gaps.push(`${label}: no vendor`);
  if (!row?.unit?.trim()) gaps.push(`${label}: no unit`);
  if (typeof row?.priceUsd !== "number" || !Number.isFinite(row.priceUsd) || row.priceUsd < 0) {
    gaps.push(`${label}: no price`);
  }
  if (row?.priceHighUsd !== undefined) {
    if (typeof row.priceHighUsd !== "number" || !Number.isFinite(row.priceHighUsd) || row.priceHighUsd < row.priceUsd) {
      gaps.push(`${label}: high price below low price`);
    }
  }
  if (!row?.priceText?.trim()) gaps.push(`${label}: no price text`);
  if (!row?.url?.trim() || !HTTP.test(row.url)) gaps.push(`${label}: no source URL`);
  if (!row?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
  if (!row?.readOn?.trim() || !ISO_DATE.test(row.readOn)) gaps.push(`${label}: no read date`);

  if ((row?.priceUsd ?? 0) > 0) {
    if (!row?.resale) {
      gaps.push(`${label}: third-party price above zero without a resale basis`);
    } else {
      const termGaps = gapsForTerm(row.resale);
      if (termGaps.length > 0) gaps.push(...termGaps.map((gap) => `${label}: ${gap}`));
      if (!row.resale.status?.trim()) gaps.push(`${label}: third-party price above zero without a resale basis`);
    }
  }
  return gaps;
}

/** Build-time gate: a market with an unsourced number or an unlicensed paid row does not render. */
export function assertMarketBenchmarks(
  rows: MarketBenchmark[] = BENCHMARKS,
  wall: ResaleWall = RESALE_WALL,
): void {
  const problems: string[] = [];
  for (const row of rows) problems.push(...gapsFor(row).map((gap) => (gap.startsWith(row.id) ? gap : `${row.id}: ${gap}`)));
  for (const term of wall.terms) {
    problems.push(...gapsForTerm(term).map((gap) => `wall ${term.id}: ${gap}`));
  }
  if (!wall.sentence?.trim()) problems.push("wall: no resale-wall sentence");
  if (wall.terms.length === 0) problems.push("wall: no quoted terms");
  if (problems.length > 0) {
    throw new Error(`per-call-market: incomplete benchmark — ${problems.join("; ")}`);
  }
}

/** The sentence the page prints beside the benchmarks, taken from the file. */
export function resaleWallSentence(): string {
  return RESALE_WALL.sentence;
}

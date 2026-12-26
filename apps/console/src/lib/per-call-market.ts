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
 *
 * #1956 (R856) adds the per-call vendor licence table. Each vendor carries a verdict, the quoted
 * clause, its URL and the date it was read; `gapsForLicenceVerdict()` fails a row missing any of
 * them, and it refuses a closed or unread vendor marked wrappable. Only an open-upstream vendor
 * can be wrapped.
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

export interface UnreadVendor {
  vendor: string;
  status?: string;
  url: string;
  reason: string;
  readOn: string;
  note?: string;
}

export interface PermissiblePurpose {
  term: string;
  statement: string;
  url: string;
  quote: string;
  readOn: string;
  note?: string;
}

export interface ResaleWall {
  sentence: string;
  terms: ResaleWallTerm[];
  unread: UnreadVendor[];
  permissiblePurpose: PermissiblePurpose;
}

export type LicenceVerdictKind = "forbids" | "no blanket ban" | "not re-read" | "no clause" | "open upstream";

export interface LicenceVerdictRow {
  id: string;
  vendor: string;
  verdict: LicenceVerdictKind | string;
  term?: string;
  url: string;
  quote: string;
  secondQuote?: string;
  readOn: string;
  note?: string;
  /** True only where the upstream licence permits resale; a closed vendor is never wrappable. */
  wrappable: boolean;
}

export interface LicenceVerdicts {
  researchId: string;
  readOn: string;
  sentence: string;
  wrapRule: string;
  rows: LicenceVerdictRow[];
}

export const RESEARCH_ID = inputs.researchId;
export const LICENCE_RESEARCH_ID = inputs.licenceResearchId;
export const LICENCE_READ_ON = inputs.licenceReadOn;
export const BUREAU_RESEARCH_ID = inputs.bureauResearchId;
export const BUREAU_READ_ON = inputs.bureauReadOn;
export const READ_ON = inputs.readOn;
export const HEADLINE = inputs.headline;
export const BAND_NOTE = inputs.bandNote;
export const BENCHMARKS: MarketBenchmark[] = inputs.benchmarks as MarketBenchmark[];
export const RESALE_WALL: ResaleWall = inputs.resaleWall as ResaleWall;
export const LICENCE_VERDICTS: LicenceVerdicts = inputs.licenceVerdicts as LicenceVerdicts;
export const LICENCE_VERDICT_ROWS: LicenceVerdictRow[] = LICENCE_VERDICTS.rows;

const LICENCE_VERDICT_KINDS: LicenceVerdictKind[] = [
  "forbids",
  "no blanket ban",
  "not re-read",
  "no clause",
  "open upstream",
];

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
  if (term?.status && term.status !== "resellable" && term.status !== "open upstream") {
    const isWallTerm = "vendor" in term;
    const hasVendorClause = isWallTerm
      ? Boolean((term as ResaleWallTerm).vendor?.trim() && term.term?.trim())
      : Boolean(term.term?.trim());
    if (!hasVendorClause) gaps.push(`${label}: not-resellable verdict without a vendor clause`);
  }
  if (term?.status === "resellable" && !("basis" in term && term.basis?.trim())) {
    gaps.push(`${label}: no resale basis`);
  }
  if (term?.status !== "resellable" && !("reason" in term && term.reason?.trim())) {
    gaps.push(`${label}: no reason`);
  }
  return gaps;
}

/** The rule-28 gaps in an unread vendor. Empty means the vendor is named with a reason and source. */
export function gapsForUnreadVendor(entry: UnreadVendor): string[] {
  const gaps: string[] = [];
  const label = entry?.vendor?.trim() || "unread vendor";
  if (!entry?.vendor?.trim()) gaps.push(`${label}: no vendor named`);
  if (!entry?.reason?.trim()) gaps.push(`${label}: no reason`);
  if (!entry?.url?.trim() || !HTTP.test(entry.url)) gaps.push(`${label}: no source URL`);
  if (!entry?.readOn?.trim() || !ISO_DATE.test(entry.readOn)) gaps.push(`${label}: no read date`);
  return gaps;
}

/** The rule-28 gaps in the permissible-purpose note. Empty means it is sourced and names §1681b(a). */
export function gapsForPermissiblePurpose(entry: PermissiblePurpose): string[] {
  const gaps: string[] = [];
  const label = entry?.term?.trim() || "permissible purpose";
  if (!entry?.term?.trim()) gaps.push("permissible purpose: no term");
  else if (!/1681b\(a\)/.test(entry.term)) gaps.push(`${label}: does not name FCRA §1681b(a)`);
  if (!entry?.statement?.trim()) gaps.push(`${label}: no statement`);
  if (!entry?.url?.trim() || !HTTP.test(entry.url)) gaps.push(`${label}: no source URL`);
  if (!entry?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
  if (!entry?.readOn?.trim() || !ISO_DATE.test(entry.readOn)) gaps.push(`${label}: no read date`);
  return gaps;
}

/** The bureau vendors named in the credit-report benchmark; the wall must quote or name each one. */
export function wallBureauVendors(rows: MarketBenchmark[] = BENCHMARKS): string[] {
  const row = rows.find((entry) => entry.id === "consumer-credit-report");
  if (!row) return [];
  return row.vendor
    .replace(/\bvia\b[\s\S]*$/i, "")
    .split("/")
    .map((vendor) => vendor.trim())
    .filter(Boolean);
}

/**
 * The resale wall's own gate: every negative verdict carries its vendor clause, URL and read date;
 * every unread vendor is named with its reason; every bureau in the credit-report benchmark is
 * either quoted in the wall or named unread; and the permissible-purpose note names FCRA §1681b(a).
 */
export function gapsForWall(
  wall: ResaleWall = RESALE_WALL,
  rows: MarketBenchmark[] = BENCHMARKS,
): string[] {
  const gaps: string[] = [];
  if (!wall?.sentence?.trim()) gaps.push("wall: no resale-wall sentence");
  if (!Array.isArray(wall?.terms) || wall.terms.length === 0) gaps.push("wall: no quoted terms");
  for (const term of wall?.terms ?? []) {
    gaps.push(...gapsForTerm(term).map((gap) => (gap.startsWith(term.id ?? "") ? gap : `wall ${term.id}: ${gap}`)));
  }
  if (!Array.isArray(wall?.unread)) {
    gaps.push("wall: no unread vendors named");
  } else {
    for (const entry of wall.unread) {
      gaps.push(...gapsForUnreadVendor(entry).map((gap) => `wall unread ${entry?.vendor?.trim() || "vendor"}: ${gap}`));
    }
  }
  const unreadNames = (wall?.unread ?? []).map((entry) => entry.vendor?.trim().toLowerCase()).filter(Boolean);
  const termNames = (wall?.terms ?? []).map((term) => `${term.vendor ?? ""} ${term.term ?? ""}`.toLowerCase());
  for (const bureau of wallBureauVendors(rows)) {
    const key = bureau.toLowerCase();
    const quoted = termNames.some((name) => name.includes(key));
    const namedUnread = unreadNames.some((name) => name.includes(key));
    if (!quoted && !namedUnread) gaps.push(`wall: unread vendor ${bureau} is not named`);
  }
  gaps.push(...gapsForPermissiblePurpose(wall?.permissiblePurpose));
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

/** The rule-28 gaps in one per-call vendor licence row. Empty means the row may be published. */
export function gapsForLicenceVerdict(row: LicenceVerdictRow): string[] {
  const gaps: string[] = [];
  const label = row?.id?.trim() || row?.vendor?.trim() || "licence row";
  if (!row?.vendor?.trim()) gaps.push(`${label}: no vendor`);
  if (!row?.verdict?.trim()) gaps.push(`${label}: no verdict`);
  else if (!LICENCE_VERDICT_KINDS.includes(row.verdict as LicenceVerdictKind)) {
    gaps.push(`${label}: unknown verdict ${JSON.stringify(row.verdict)}`);
  }
  if (!row?.url?.trim() || !HTTP.test(row.url)) gaps.push(`${label}: no source URL`);
  if (!row?.quote?.trim()) gaps.push(`${label}: no quoted clause`);
  if (!row?.readOn?.trim() || !ISO_DATE.test(row.readOn)) gaps.push(`${label}: no read date`);
  if (row?.wrappable === true && row.verdict !== "open upstream") {
    gaps.push(`${label}: closed vendor marked wrappable`);
  }
  if (row?.verdict === "open upstream" && row.wrappable !== true) {
    gaps.push(`${label}: open-upstream vendor not marked wrappable`);
  }
  return gaps;
}

/** The licence table's own gaps: a sentence, a wrap rule and at least one complete row. */
export function gapsForLicenceVerdicts(
  rows: LicenceVerdictRow[] = LICENCE_VERDICT_ROWS,
  block: LicenceVerdicts = LICENCE_VERDICTS,
): string[] {
  const gaps: string[] = [];
  if (!block?.sentence?.trim()) gaps.push("licence table: no sentence");
  if (!block?.wrapRule?.trim()) gaps.push("licence table: no wrap rule");
  if (!Array.isArray(rows) || rows.length === 0) gaps.push("licence table: no vendor rows");
  for (const row of rows) {
    gaps.push(...gapsForLicenceVerdict(row).map((gap) => (gap.startsWith(row.id ?? "") ? gap : `${row.id}: ${gap}`)));
  }
  return gaps;
}

/** Build-time gate: an incomplete or wrongly-wrappable licence row stops the page. */
export function assertLicenceVerdicts(
  rows: LicenceVerdictRow[] = LICENCE_VERDICT_ROWS,
  block: LicenceVerdicts = LICENCE_VERDICTS,
): void {
  const problems = gapsForLicenceVerdicts(rows, block);
  if (problems.length > 0) {
    throw new Error(`per-call-market: incomplete licence verdict — ${problems.join("; ")}`);
  }
}

/** Only open-upstream vendors can be wrapped. Empty is a valid answer for a closed vendor list. */
export function wrappableVendors(rows: LicenceVerdictRow[] = LICENCE_VERDICT_ROWS): LicenceVerdictRow[] {
  return rows.filter((row) => row.wrappable === true && row.verdict === "open upstream");
}

/** Build-time gate: a market with an unsourced number or an unlicensed paid row does not render. */
export function assertMarketBenchmarks(
  rows: MarketBenchmark[] = BENCHMARKS,
  wall: ResaleWall = RESALE_WALL,
): void {
  const problems: string[] = [];
  for (const row of rows) problems.push(...gapsFor(row).map((gap) => (gap.startsWith(row.id) ? gap : `${row.id}: ${gap}`)));
  problems.push(...gapsForWall(wall, rows));
  if (problems.length > 0) {
    throw new Error(`per-call-market: incomplete benchmark — ${problems.join("; ")}`);
  }
}

/** The sentence the page prints beside the benchmarks, taken from the file. */
export function resaleWallSentence(): string {
  return RESALE_WALL.sentence;
}

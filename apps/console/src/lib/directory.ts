/**
 * The public x402 merchant directory (#497).
 *
 * Everything on `/directory` and `/directory.json` comes from `directory.generated.json`, written by
 * `ops/bin/directory-build.mjs` from the checked-seller census and x402scan's recipient snapshot. The page and the
 * agent endpoint both call into this module, so there is one list, not two that are supposed to match.
 *
 * The rules this module enforces, and the page repeats in prose:
 *
 *  - a listing means the host answered a payment challenge when we asked, not that anybody paid it;
 *  - demand is only shown where x402scan published it for the row's `payTo`, with the explorer named and dated; a
 *    row with no match says `not known`, never `0`;
 *  - rows are ordered by observed price, cheapest first, and that order is not a ranking of quality;
 *  - every row's `upstream` is the vendor or dataset its host's own catalogue names for the route, or the literal
 *    `unstated` — never guessed from the hostname — and `unstated` is rendered so the gap stays visible.
 */
import generated from "@/lib/directory.generated.json";

export interface X402scanDemand {
  recipient: string;
  url: string;
  payments: number;
  valueUsd: number;
  source: "x402scan";
  capturedOn: string;
}

/** One live read of a resource's 402. `unreadable` keeps its cause and is never a price. */
export interface DirectoryLiveProbe {
  readAt: string;
  status: number | null;
  source: "header" | "body" | null;
  version: number | null;
  amountAtomic: string | null;
  amountUsd: number | null;
  network: string | null;
  cause: string | null;
}

export interface DirectoryLive {
  readAt: string;
  /** `agrees` · a stale fixed price replaced (`refreshed`) · `varies` for a dynamic quote · `unreadable`. */
  verdict: "agrees" | "mismatch" | "refreshed" | "varies" | "unreadable";
  amountAtomic?: string | null;
  amountUsd: number | null;
  network?: string | null;
  cause: string | null;
  probes: DirectoryLiveProbe[];
}

export interface DirectoryRow {
  host: string;
  resource: string;
  /** The vendor or dataset the host's own catalogue names for the route, or the literal `unstated`. */
  upstream: string;
  category: string;
  categoryBasis: "path" | "listing-description" | "default";
  priceUsd: number;
  priceUnit: "request";
  /** When this stored price was last read from the 402 (#1910). A dynamic row's number is only its last quote. */
  quotedAt: string;
  /** True when the quote depends on the request: the row shows no flat amount, only the varies label. */
  dynamic: boolean;
  /** The last live read and its verdict against the stored number (#1910). */
  live: DirectoryLive;
  method: string;
  chain: string;
  chains: string[];
  challengeBytes: number;
  firstVerifiedOn: string;
  lastVerifiedOn: string;
  verifiedSource: string;
  payTo: string;
  x402scan: X402scanDemand | null;
}

export interface DirectoryTaxonomyEntry {
  id: string;
  label: string;
  definition: string;
  count: number;
}

export interface DirectorySnapshot {
  schema: string;
  $schema: string;
  generatedAt: string | null;
  verifiedOn: string | null;
  firstVerifiedOn: string | null;
  source: {
    census: {
      name: string;
      verifiedOn: string | null;
      generatedAt: string | null;
      method: string | null;
      predicate: string | null;
    };
    history: { name: string; verifiedOn: string | null }[];
    demand: {
      source: "x402scan";
      url: string;
      capturedOn: string;
      level: "recipient";
      note: string;
    } | null;
    upstream: {
      capturedOn: string;
      method: string;
      evidence: string;
    };
    prices?: {
      capturedOn: string;
      method: string;
      script: string;
    };
  };
  ordering: { by: string; direction: string; tieBreak: string; reason: string };
  taxonomy: DirectoryTaxonomyEntry[];
  counts: {
    resources: number;
    hosts: number;
    censusRows: number;
    notAnswered: number;
    byCategory: Record<string, number>;
    withDemand: number;
    withoutDemand: number;
    withUpstream: number;
    unstated: number;
  };
  rows: DirectoryRow[];
}

/** The committed snapshot. Regenerate the census with `/work/ops/bin/directory-build.mjs`, then apply the upstream backfill with `node scripts/backfill-directory-upstream.mjs`; never edit this file by hand. */
export const DIRECTORY: DirectorySnapshot = generated as DirectorySnapshot;

/**
 * A row is shown only when it can be dated and traced. This is defense in depth: the generator already refuses to
 * write an undated row, and the check fails if one appears. A missing row is counted on the page, not silently lost.
 */
export function hasEvidence(row: DirectoryRow): boolean {
  return (
    typeof row.host === "string" &&
    row.host.trim() !== "" &&
    typeof row.resource === "string" &&
    /^https:\/\//.test(row.resource) &&
    typeof row.upstream === "string" &&
    row.upstream.trim() !== "" &&
    Number.isFinite(row.priceUsd) &&
    row.priceUsd >= 0 &&
    typeof row.firstVerifiedOn === "string" &&
    !Number.isNaN(Date.parse(row.firstVerifiedOn)) &&
    typeof row.lastVerifiedOn === "string" &&
    !Number.isNaN(Date.parse(row.lastVerifiedOn)) &&
    typeof row.verifiedSource === "string" &&
    row.verifiedSource.trim() !== "" &&
    Number.isFinite(row.challengeBytes) &&
    row.challengeBytes > 0 &&
    typeof row.quotedAt === "string" &&
    !Number.isNaN(Date.parse(row.quotedAt)) &&
    typeof row.dynamic === "boolean"
  );
}

export interface DirectoryView {
  rows: DirectoryRow[];
  withheld: number;
  byCategory: DirectoryTaxonomyEntry[];
}

/** The page's rows and its category counts, derived from the same snapshot the JSON endpoint serves. */
export function directoryView(snapshot: DirectorySnapshot = DIRECTORY): DirectoryView {
  const rows = snapshot.rows.filter(hasEvidence);
  const byCategory = snapshot.taxonomy.map((entry) => ({
    ...entry,
    count: rows.filter((row) => row.category === entry.id).length,
  }));
  return { rows, withheld: snapshot.rows.length - rows.length, byCategory };
}

/** What a dynamic row's price cell says instead of a number: the 402 is the authority (#1910). */
export const DYNAMIC_PRICE_LABEL = "live price varies — check the 402";

/**
 * The price cell for one row (#1910).
 *
 * A dynamic row never shows a flat amount: its stored number is one quote of a moving price, so the cell
 * says so and points at the 402. A fixed row shows the dated quote, and an unreadable live read is named
 * rather than implied. `quotedAt` is printed with every number so a price is never read as timeless.
 */
export function priceCell(row: DirectoryRow): { text: string; note: string | null } {
  const quotedOn = String(row.quotedAt ?? "undated").slice(0, 10);
  // priceUsd is the snapshot's already-validated JSON number (see hasEvidence); do not re-coerce a row field here,
  // the numeric-decode guard reserves column decoding for lib/numeric.ts.
  const quotedPrice = typeof row.priceUsd === "number" && Number.isFinite(row.priceUsd) ? `$${row.priceUsd.toFixed(4)}` : "quote unreadable";
  if (row.dynamic) return { text: DYNAMIC_PRICE_LABEL, note: `last quote ${quotedPrice} on ${quotedOn}` };
  if (row.live?.verdict === "unreadable") {
    return { text: quotedPrice, note: `quoted ${quotedOn}; live 402 unreadable (${row.live.cause ?? "no cause recorded"})` };
  }
  return { text: quotedPrice, note: `quoted ${quotedOn}` };
}

/** Counts the page states: how many rows are dynamic and how many live reads are unreadable. */
export function priceCounts(snapshot: DirectorySnapshot = DIRECTORY): { dynamic: number; unreadable: number } {
  return {
    dynamic: snapshot.rows.filter((row) => row.dynamic).length,
    unreadable: snapshot.rows.filter((row) => row.live?.verdict === "unreadable").length,
  };
}

/** What the page says about where the prices came from and why a dynamic row has no single number. */
export function priceSentence(snapshot: DirectorySnapshot = DIRECTORY): string {
  const { dynamic, unreadable } = priceCounts(snapshot);
  const capturedOn = snapshot.source.prices?.capturedOn ?? "an unrecorded date";
  return (
    `Every price is a dated quote from the seller's unpaid 402, read on ${capturedOn} — the live 402 is the authority, not this table. ` +
    `${dynamic} row${dynamic === 1 ? " is" : "s are"} marked dynamic and show no flat amount, because the quote moves with the request; ` +
    `${unreadable} row${unreadable === 1 ? "'s" : "s'"} live read was unreadable and keeps its cause instead of a number.`
  );
}

export const PRICE_LIMITS = [
  "A directory price is one quote at one time, not the price: a dynamic seller quotes per request and the 402 is what a caller is actually offered.",
  "The amount is what the seller advertised in the unpaid challenge, in the asset's own units; it is not a settled payment.",
  "A row whose live read was unreadable shows its last quote and the cause of the failed read. It is never shown as $0.",
] as const;

/** The literal value a row carries when its host's catalogue names no upstream. Shown, never blank. */
export const UPSTREAM_UNSTATED = "unstated";

/** What the table cell shows for a row: the named upstream, or the visible word `unstated`. */
export function upstreamLabel(upstream: string | null | undefined): string {
  return typeof upstream === "string" && upstream.trim() !== "" ? upstream : UPSTREAM_UNSTATED;
}

/** The published count of rows that name an upstream and rows that say `unstated`. */
export function upstreamCounts(snapshot: DirectorySnapshot = DIRECTORY): { withUpstream: number; unstated: number } {
  const unstated = snapshot.rows.filter((row) => upstreamLabel(row.upstream) === UPSTREAM_UNSTATED).length;
  return { withUpstream: snapshot.rows.length - unstated, unstated };
}

/** What the page says about where upstreams came from and how many rows cannot name one. */
export function upstreamSentence(snapshot: DirectorySnapshot = DIRECTORY): string {
  const { counts } = snapshot;
  return `${counts.withUpstream} of the ${counts.resources} rows name an upstream; ${counts.unstated} say unstated because their hostname's own catalogue names none. Upstreams were read from each host's own catalogue on ${snapshot.source.upstream?.capturedOn ?? "an unrecorded date"}; none was guessed from a hostname.`;
}

/** The exact object `/directory.json` serves. The page reads `DIRECTORY`; the test asserts both carry the same rows. */
export function directoryPayload(snapshot: DirectorySnapshot = DIRECTORY): DirectorySnapshot {
  return snapshot;
}

/**
 * The free HTTP search over `/directory.json` (#1268).
 *
 * The row exists because x402scan charges $0.01 for `resources/search`: a paywall on the
 * discovery step. `/directory.json` stays a 200 with no payment challenge, and these query
 * parameters filter it in place:
 *
 *   ?q=<text>        every whitespace-separated term appears (case-insensitive) across host,
 *                    resource path, category id and label, method, chain, payTo and source
 *   ?host=<text>     host substring
 *   ?category=<id>   category id or label (case-insensitive)
 *   ?method=GET|POST
 *   ?minPrice=<usd>  inclusive floor
 *   ?maxPrice=<usd>  inclusive ceiling
 *
 * Filters combine with AND. Rows keep the snapshot's price-ascending order. The matched
 * payload keeps the snapshot envelope and recomputes the row-facing counts; `censusRows` and
 * `notAnswered` still describe the source census, and `search` names the filter and totals.
 */
export interface DirectoryQuery {
  q?: string;
  host?: string;
  category?: string;
  method?: string;
  minPrice?: number;
  maxPrice?: number;
}

export interface DirectorySearchSummary {
  q: string | null;
  host: string | null;
  category: string | null;
  method: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  matched: number;
  total: number;
}

export interface DirectorySearchSnapshot extends DirectorySnapshot {
  search: DirectorySearchSummary;
}

function cleanParam(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function priceParam(value: string | null): number | undefined {
  const trimmed = cleanParam(value);
  if (trimmed === undefined) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function parseDirectoryQuery(params: URLSearchParams): DirectoryQuery {
  const query: DirectoryQuery = {};
  const q = cleanParam(params.get("q"));
  const host = cleanParam(params.get("host"));
  const category = cleanParam(params.get("category"));
  const method = cleanParam(params.get("method"));
  const minPrice = priceParam(params.get("minPrice"));
  const maxPrice = priceParam(params.get("maxPrice"));
  if (q !== undefined) query.q = q;
  if (host !== undefined) query.host = host;
  if (category !== undefined) query.category = category;
  if (method !== undefined) query.method = method;
  if (minPrice !== undefined) query.minPrice = minPrice;
  if (maxPrice !== undefined) query.maxPrice = maxPrice;
  return query;
}

export function hasDirectoryQuery(query: DirectoryQuery): boolean {
  return Object.values(query).some((value) => value !== undefined);
}

function searchableText(snapshot: DirectorySnapshot, row: DirectoryRow): string {
  return [
    row.host,
    row.resource,
    row.category,
    categoryLabel(snapshot, row.category),
    row.method,
    row.chain,
    ...row.chains,
    row.payTo,
    row.verifiedSource,
    row.priceUsd.toFixed(4),
    row.x402scan?.recipient ?? "",
    row.x402scan?.url ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

function matchesQuery(snapshot: DirectorySnapshot, row: DirectoryRow, query: DirectoryQuery): boolean {
  if (query.q !== undefined) {
    const terms = query.q.toLowerCase().split(/\s+/).filter(Boolean);
    const text = searchableText(snapshot, row);
    if (!terms.every((term) => text.includes(term))) return false;
  }
  if (query.host !== undefined && !row.host.toLowerCase().includes(query.host.toLowerCase())) return false;
  if (query.category !== undefined) {
    const wanted = query.category.toLowerCase();
    const label = categoryLabel(snapshot, row.category).toLowerCase();
    if (row.category.toLowerCase() !== wanted && label !== wanted) return false;
  }
  if (query.method !== undefined && row.method.toUpperCase() !== query.method.toUpperCase()) return false;
  if (query.minPrice !== undefined && row.priceUsd < query.minPrice) return false;
  if (query.maxPrice !== undefined && row.priceUsd > query.maxPrice) return false;
  return true;
}

/**
 * Filter the directory for `/directory.json`. No filters returns the snapshot unchanged; any
 * recognised filter returns the same envelope with only the matching rows and matching counts.
 */
export function directorySearchPayload(
  snapshot: DirectorySnapshot = DIRECTORY,
  params: URLSearchParams = new URLSearchParams(),
): DirectorySnapshot | DirectorySearchSnapshot {
  const query = parseDirectoryQuery(params);
  if (!hasDirectoryQuery(query)) return snapshot;

  const rows = snapshot.rows.filter((row) => matchesQuery(snapshot, row, query));
  const byCategory: Record<string, number> = Object.fromEntries(snapshot.taxonomy.map((entry) => [entry.id, 0]));
  for (const row of rows) byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
  const withDemand = rows.filter((row) => row.x402scan !== null).length;
  const taxonomy = snapshot.taxonomy.map((entry) => ({ ...entry, count: byCategory[entry.id] ?? 0 }));

  return {
    ...snapshot,
    taxonomy,
    counts: {
      ...snapshot.counts,
      resources: rows.length,
      hosts: new Set(rows.map((row) => row.host)).size,
      byCategory,
      withDemand,
      withoutDemand: rows.length - withDemand,
    },
    rows,
    search: {
      q: query.q ?? null,
      host: query.host ?? null,
      category: query.category ?? null,
      method: query.method ?? null,
      minPrice: query.minPrice ?? null,
      maxPrice: query.maxPrice ?? null,
      matched: rows.length,
      total: snapshot.rows.length,
    },
  };
}

export function categoryLabel(snapshot: DirectorySnapshot, id: string): string {
  return snapshot.taxonomy.find((entry) => entry.id === id)?.label ?? id;
}

const PRESENT = new Intl.NumberFormat("en-US");

/** Dollars, four decimals — the census prices span $0.001–$0.20 and rounding to cents would erase the low end. */
export function formatPrice(value: number): string {
  return `$${value.toFixed(4)}`;
}

export function formatBytes(value: number): string {
  return `${PRESENT.format(value)} B`;
}

export function formatPayments(value: number): string {
  return `${PRESENT.format(value)} payments`;
}

/** The value the explorer publishes is micro-USDC; render it as USD without implying we measured it. */
export function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The demand cell: explorer figures with their source and date, or the honest unknown. Never zero. */
export function demandLabel(demand: X402scanDemand | null): string {
  if (demand === null) return "not known";
  return `${formatPayments(demand.payments)} · ${formatUsd(demand.valueUsd)}`;
}

/** A path for the table's second line; the full resource is the link. */
export function resourcePath(resource: string): string {
  try {
    const url = new URL(resource);
    return `${url.pathname}${url.search}`;
  } catch {
    return resource;
  }
}

/** One sentence the page must carry verbatim — the difference between a listing and a payment. */
export const LISTING_MEANING =
  "A listing means this host answered a payment challenge when we asked — not that anybody paid it.";

/** Why this order, stated once so the table is not read as a leaderboard. */
export const ORDER_EXPLANATION =
  "Rows are ordered by the price the 402 quoted, cheapest first, then by host. Price is the only field comparable across unlike services; the order is not a ranking of quality, and no one paid to be listed.";

/** What the census covers, and what it does not. */
export function coverageSentence(snapshot: DirectorySnapshot = DIRECTORY): string {
  const { counts } = snapshot;
  return `${counts.resources} resources across ${counts.hosts} hostnames answered a correct x402 v2 challenge in the census; the ${counts.notAnswered} endpoints (resources) that did not return a correct challenge are not listed.`;
}

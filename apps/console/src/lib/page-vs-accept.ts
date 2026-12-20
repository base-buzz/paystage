/**
 * Row #1705 — the census price field: quote the seller's 402 accept, not the observatory pagePrice.
 *
 * R647 measured the 2026-12-19 census sweep: of 4,432 hosts holding both a pagePrice and a 402 accept,
 * 4,005 match and 427 differ — 85 advertise more than every accept (page-higher outliers), 263
 * advertise less (106 with pagePrice 0), 79 are mixed — and 246 hosts quote different prices across
 * their accepts.
 *
 * The rule this module carries to 402board:
 *   - the **quote** is the 402 accept amount on the route and network a payer calls (`accept.amount`,
 *     `accept.network`, `accept.asset`) — what the payment challenge asks the payer to pay;
 *   - `pagePrice` is the observatory's **advertised/cheapest** price — a listing, not a quote.
 *
 * The generated mirror is a byte copy of `docs/state/page-vs-accept-2026-12-19.json`; no figure is
 * retyped here.
 */
import generated from "@/lib/page-vs-accept.generated.json";

export interface PageVsAccept {
  schema: string;
  row: number;
  sourceRow: string;
  measuredOn: string;
  measuredAt: string;
  sweep: { path: string; at: string | null; rows: number; both: number };
  source: string;
  labels: {
    quote: string;
    quoteField: string;
    advertised: string;
    advertisedField: string;
    statement: string;
  };
  counts: {
    both: number;
    match: number;
    matchPct: number;
    differ: number;
    differPct: number;
    higher: number;
    lower: number;
    pageZero: number;
    mixed: number;
    networkVarying: number;
  };
  priceField: {
    advertised: { field: string; label: string; role: string };
    quote: { field: string; label: string; role: string };
    statement: string;
    example: PriceFieldRow | null;
  };
  examples: { pageHigher: HostListRow[]; pageLower: HostListRow[] };
  differingHosts: PriceFieldRow[];
  pageHigherOutliers: HostListRow[];
  pageZeroHosts: HostListRow[];
  mixedHosts: HostListRow[];
  networkVaryingHosts: PriceFieldRow[];
  matchingHosts: string[];
}

export interface PriceAccept {
  network: string;
  asset: string;
  amount: string;
  usd: number;
  payTo?: string | null;
}

export interface PerNetworkAccept {
  network: string;
  pricesUsd: number[];
  accepts: { asset: string; amount: string; usd: number; payTo?: string | null }[];
}

export interface PriceFieldRow {
  host: string;
  method: string | null;
  path: string | null;
  advertised: { field: string; role: string; label: string; usd: number };
  quote: {
    field: string;
    role: string;
    label: string;
    minUsd: number;
    maxUsd: number;
    accepts: PriceAccept[];
    byNetwork: PerNetworkAccept[];
  };
  direction: "match" | "higher" | "lower" | "mixed";
  pageZero: boolean;
  factor: number | null;
  outlier: boolean;
  differing: boolean;
  networkVarying: boolean;
  whichIsQuote: string;
}

export interface HostListRow {
  host: string;
  method: string | null;
  path: string | null;
  advertisedUsd: number;
  acceptMinUsd: number;
  acceptMaxUsd: number;
  quote: { network: string | null; asset: string | null; amount: string | null; usd: number }[];
  factor: number | null;
  outlier?: boolean;
}

export const PAGE_VS_ACCEPT = generated as unknown as PageVsAccept;

const byHost = new Map<string, PriceFieldRow>();
for (const row of PAGE_VS_ACCEPT.differingHosts) byHost.set(row.host, row);
for (const row of PAGE_VS_ACCEPT.networkVaryingHosts) if (!byHost.has(row.host)) byHost.set(row.host, row);

/** The dated label and the quote/advertised rule, read from the record so copy cannot drift. */
export const PAGE_VS_ACCEPT_DATE = PAGE_VS_ACCEPT.measuredOn;
export const QUOTE_LABEL = PAGE_VS_ACCEPT.labels.quote;
export const ADVERTISED_LABEL = PAGE_VS_ACCEPT.labels.advertised;
export const PAGE_VS_ACCEPT_STATEMENT = PAGE_VS_ACCEPT.labels.statement;
export const PAGE_VS_ACCEPT_COUNTS = PAGE_VS_ACCEPT.counts;

export function pageVsAcceptFor(host: string): PriceFieldRow | null {
  return byHost.get(host.toLowerCase()) ?? null;
}

export function pageVsAcceptDifferingHosts(): PriceFieldRow[] {
  return PAGE_VS_ACCEPT.differingHosts;
}

export function pageVsAcceptNetworkVaryingHosts(): PriceFieldRow[] {
  return PAGE_VS_ACCEPT.networkVaryingHosts;
}

export function pageVsAcceptSampleDate(): string {
  return PAGE_VS_ACCEPT.measuredOn;
}

/** Which figure is the quote for a host: the 402 accept, never the advertised pagePrice. */
export function whichIsQuote(row: { pagePrice: number; accepts: { network?: string; asset?: string; amount?: string | number }[] }): {
  quote: "402-accept";
  advertised: "pagePrice";
} {
  void row;
  return { quote: "402-accept", advertised: "pagePrice" };
}

export function pageVsAcceptLine(field: PriceFieldRow): string {
  const quote =
    field.quote.minUsd === field.quote.maxUsd
      ? `$${field.quote.minUsd}`
      : `$${field.quote.minUsd}–$${field.quote.maxUsd}`;
  return `402 accept quote ${quote} on ${field.quote.byNetwork.map((net) => net.network).join(", ")} · advertised/cheapest pagePrice $${field.advertised.usd} (not a quote)`;
}

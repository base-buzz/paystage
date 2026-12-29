/**
 * The market population (#598).
 *
 * The board used to rank only the hosts our probe had called — 27–30 of them — and called that "the board". The market
 * is larger: `listings.generated.json` is a committed copy of the listings ingest (`bin/ingest-listings.mjs`), 5,705
 * merged host listings, 5,073 of which came from the x402 Observatory; the rest are merged from other listings. This
 * module loads that copy and exposes the ranked rows as `marketSellers()`; it never reads `/work/ops` at request time,
 * because a deploy must not depend on the ops tree.
 *
 * **The published settled figure is not this snapshot's `counts.settled` (#746).** That field is a hand-carried count
 * from the 2026-11-30 copy; the tab label and the provenance sentence read `withTransfer` and `at` from the observatory's
 * own capture (`market-observatory.generated.json`), number and date together, because a sentence that shows a date it
 * does not read is the next version of this bug.
 *
 * Two rules it enforces, and the page repeats in prose:
 *
 *  - **A listing is a claim; a settlement is evidence.** `settled` and `transfers7d` come from the x402 Observatory,
 *    which counts USDC transfers to payout addresses over 7 days. They are not our index and the page says so.
 *  - **Missing is `unknown`, never 0.** 632 atlas-only listings carry no transfer fields at all; a seller whose
 *    `transfers7d` is absent is not ranked with a zero, it is kept out of the settled population and counted.
 *
 * The join to `events` is not done here: the listings file carries **no payee address**, so this module also exposes the
 * host→payee index the board has from its own probe (`directory.generated.json`). `deriveMarket()` in board-model joins
 * the two by lower-cased host and payee.
 */
import generated from "@/lib/listings.generated.json";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

export interface MarketListing {
  host: string;
  listed: boolean;
  settled: boolean;
  provenance: string[];
  name: string | null;
  /** The observatory's flag at its last check — a record, dated by `checkedAt`, not by the price's capture. */
  live: boolean | null;
  responseMs: number | null;
  /**
   * The price this row advertises. Its date is the capture's `generatedAt`, because the upstream row
   * carries no price timestamp: `checkedAt` is the per-host check date and did not move while the
   * price did (#776 / R125). `uptime72h` is deliberately absent — it is frozen at the same check and
   * a published sentence may not use it without that date or a probe of our own.
   */
  cheapestUsd: number | null;
  /** USDC transfers to payout addresses in the observatory's 7-day window. Absent (not zero) on atlas-only rows. */
  transfers7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  networks: string[];
  sharedPayout: boolean;
  verifiedBy: string | null;
  checkedAt: string | null;
  /**
   * The last check's HTTP status (#1916): a 5xx is a down state; a 2xx/3xx/4xx answer leaves a stale
   * check a confidence marker. Absent on the 2026-11-30 listings copy, which predates the field.
   */
  lastCheck?: { httpStatus: number | null; note: string | null } | null;
  /** An independent probe when one is recorded; a failed probe is down (#1916), not a stale check. */
  probe?: { status: number | null; failed?: boolean | null } | null;
  routes: number | null;
  minPriceUsd: number | null;
  toolList: boolean;
}

export interface ListingsSnapshot {
  generatedAt: string;
  sources: { observatory: number; atlas: number; censusAdvertised: number | null };
  counts: { total: number; listed: number; withToolList: number; priced: number; settled: number; bothPricedAndSettled: number };
  listings: MarketListing[];
}

/** The committed snapshot. Regenerate by copying the market file, never by editing this one. */
export const MARKET: ListingsSnapshot = generated as ListingsSnapshot;

/**
 * The window the market tab ranks over. One constant, so the tab label, the table caption and the
 * meta description cannot state three different windows (#1156).
 */
export const MARKET_WINDOW_DAYS = 7;

/** Where the snapshot came from and when it was captured — printed beside every number it supplies. */
export const MARKET_SOURCE = {
  source: "x402 Observatory",
  capturedOn: "2026-12-01",
  generatedAt: MARKET.generatedAt,
  windowDays: MARKET_WINDOW_DAYS,
  definition:
    "USDC transfers to payout addresses over 7 days — source-reported, chain undocumented — the observatory's count, not our index and not HTTP calls; its own income sentence is \"income is all USDC received by its payout address on Base, whatever the source\", transfers7d's event and chain are not documented, and it publishes no per-chain split",
} as const;

export interface MarketSeller {
  host: string;
  name: string | null;
  /** The observatory's 7-day settlement count. A number or `null` — never a zero standing in for missing. */
  settlements7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  networks: string[];
  /**
   * The observatory's `live` flag at its last check (#1912). It is the answer to the last check, not a
   * prediction of what the host answers now: on 12-19 four down hosts read `live:true` because their
   * check dated 11-20 or 12-07, and five `live:false` hosts answered 200/403 the same day (R819). It
   * is never shown without the age of `checkedAt` beside it.
   */
  live: boolean | null;
  checkedAt: string | null;
  /**
   * The last check's own HTTP status (#1916). A 5xx makes the row down; a 2xx/3xx/4xx answer leaves
   * a stale check a confidence marker. `null` when the capture did not record a status.
   */
  lastCheck?: { httpStatus: number | null; note: string | null } | null;
  /** An independent probe (a later check), when one is recorded; a failed probe makes the row down. */
  probe?: { status: number | null; failed?: boolean | null } | null;
  provenance: string[];
  /** True when the seller names Base mainnet among its networks. */
  base: boolean;
  /** Payee addresses our own probe recorded for this host, lower-cased. Empty when the probe never saw it. */
  payees: string[];
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The settled population, ranked by the observatory's 7-day settlement count, then by host. */
export function marketSellers(snapshot: ListingsSnapshot = MARKET): MarketSeller[] {
  const sellers: MarketSeller[] = [];
  for (const listing of snapshot.listings) {
    if (!listing.settled) continue;
    const settlements7d = asNumber(listing.transfers7d);
    if (settlements7d === null) continue; // a settled flag with no count is not a ranking fact
    sellers.push({
      host: listing.host.trim().toLowerCase(),
      name: listing.name,
      settlements7d,
      payers7d: asNumber(listing.payers7d),
      income7dUsd: asNumber(listing.income7dUsd),
      networks: Array.isArray(listing.networks) ? listing.networks : [],
      live: typeof listing.live === "boolean" ? listing.live : null,
      checkedAt: listing.checkedAt,
      lastCheck: listing.lastCheck
        ? { httpStatus: asNumber(listing.lastCheck.httpStatus), note: listing.lastCheck.note ?? null }
        : null,
      probe: listing.probe ? { status: asNumber(listing.probe.status), failed: listing.probe.failed === true } : null,
      provenance: Array.isArray(listing.provenance) ? listing.provenance : [],
      base: Array.isArray(listing.networks) && listing.networks.includes("eip155:8453"),
      payees: [],
    });
  }
  sellers.sort((a, b) => (b.settlements7d ?? 0) - (a.settlements7d ?? 0) || a.host.localeCompare(b.host));
  return sellers;
}

/** From `snapshot.listings` to the settled rows the board ranks. The difference is reported, not lost. */
/**
 * The composition of the market population, as the snapshot records it.
 *
 * The board used to credit the observatory for the whole 5,705 and that was false: `sources` says **observatory 5,073** and the rest are merged from
 * other listings. **A page may state what a source contributed; it may not credit it for a total it does not hold** — the failure was in the step from
 * artefact to sentence, which is why the fix is here rather than in the data.
 */
export function marketSources(snapshot: ListingsSnapshot = MARKET): ListingsSnapshot["sources"] {
  return snapshot.sources;
}

export function marketCounts(snapshot: ListingsSnapshot = MARKET): {
  total: number;
  settledFlag: number;
  settledWithCount: number;
  withoutTransferFields: number;
} {
  let settledFlag = 0;
  let withoutTransferFields = 0;
  for (const listing of snapshot.listings) {
    if (listing.settled) settledFlag += 1;
    if (asNumber(listing.transfers7d) === null) withoutTransferFields += 1;
  }
  return { total: snapshot.listings.length, settledFlag, settledWithCount: marketSellers(snapshot).length, withoutTransferFields };
}

/**
 * The page's tab label. One place, so the label and the count cannot drift.
 *
 * #746: the figure and its date are read together from the observatory's own capture, never from this snapshot's
 * hand-carried `counts.settled` (which is the 2026-11-30 copy, not the observatory's current figure).
 */
export function marketTabLabel(): string {
  // The tab names its population and its dimension (#907): a bare count read as "sellers".
  return `Market · observatory-reported · ${SNAPSHOT.withTransfer.toLocaleString("en-US")} host listings with a transfer in ${MARKET_WINDOW_DAYS}d · capture ${SNAPSHOT.at}`;
}

export const MARKET_NOTE =
  "These are market host listings, not the hosts we probed and not a seller count. A settlement here is a USDC transfer to the payee's payout address in the x402 Observatory's 7-day window — the observatory's count, source-reported, chain undocumented with no per-chain split, not our Base-mainnet index and not an HTTP call. The source's own sentence for its 7-day income figure is \"income is all USDC received by its payout address on Base, whatever the source\"; the event and chain of transfers7d are not documented, so the field is not a chain-complete market total, and the unread chains are Ethereum, eip155:5042, eip155:4663 and Solana. The networks column is what a host advertises, not the chain the transfers landed on." +
  " The transfers figure is a reported transfers · relative index, not settled value, because an on-chain sample of the top payees runs about 5.8× lower than the field implies (R169).";
  " (reported transfers · relative index), not settled value, because an on-chain sample of"
  " the top payees runs about 5.8× lower than the field implies (R169)."

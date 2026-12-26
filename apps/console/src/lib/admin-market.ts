import "server-only";

import { PAYEE_MARKET } from "@/lib/market-payees";
import { PRICED_PROVIDER_CAPTURE_DATE, PROVIDER_RESOURCES } from "@/lib/provider-resources";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { formatDay, formatInteger, formatPercent } from "@/lib/admin-format";
import { MARKET_POPULATION, MARKET_SHARES, type MarketDenominatorKind } from "@/lib/market-population";

/**
 * The Market tab: what the market page already measures, on one operator screen.
 *
 * **No second derivation.** Every figure below is imported from the module that already publishes it:
 * the distinct-payee count from `market-payees`, the priced-provider count and the p50 from
 * `provider-resources`, and the observatory's window line from `market-observatory.generated.json`
 * (the same capture and arithmetic the market tab prints). The admin page adds a window/`n`/as-of
 * frame around them; it does not re-measure.
 *
 * There is **no live market table** to read instead: the observatory capture, the payee sweep and the
 * provider-resources snapshot are committed artefacts that the console already ships, and the task's
 * own rule permits a generated artefact where no live table exists. The tab says which capture each
 * figure came from, with that capture's own date.
 */

const OBSERVATORY = SNAPSHOT as {
  at: string;
  window: string;
  providers: number;
  withTransfer: number;
  withTransferShare?: number;
  history?: Array<{
    at: string;
    window: string | null;
    providers: number | null;
    withTransfer: number | null;
    transfers7d?: number | null;
    payerAddresses7d?: number | null;
    top10Share?: number | null;
    incomeCountedUsd: number | null;
    incomeNaiveUsd: number | null;
  }>;
};

export interface MarketFigure {
  value: number | null;
  asOf: string | null;
  n: number | null;
}

export interface MarketSeriesPoint {
  at: string;
  providers: number | null;
  payers: number | null;
  transfers7d: number | null;
  incomeCountedUsd: number | null;
  incomeNaiveUsd: number | null;
  top10Share: number | null;
}

export interface MarketPopulationView {
  measuredOn: string;
  window: string;
  probed: number;
  answered402: number;
  realPayee: number;
  never402: number;
  null402: number;
  zeroAddresses: string[];
  definitions: Record<MarketDenominatorKind, string>;
  shares: Array<{
    id: string;
    label: string;
    numerator: number;
    denominatorKind: MarketDenominatorKind;
    denominator: number;
    window: string;
    pct: string;
  }>;
}

export interface MarketData {
  readAt: string;
  sellers: MarketFigure;
  hosts402: MarketFigure;
  median: { p50Usd: number | null; p90Usd: number | null; asOf: string | null; n: number | null };
  windowSpread: {
    statement: string;
    asOf: string | null;
    window: string;
    n: number | null;
    share: {
      numerator: number;
      denominator: number;
      denominatorKind: MarketDenominatorKind;
      window: string;
      pct: string;
    } | null;
  };
  population: MarketPopulationView;
  /** The committed observatory series (oldest first) behind the Market tab's capture figures. */
  series: MarketSeriesPoint[];
}

/** The committed capture series, ordered oldest first, with unreadable fields left null. */
export function marketSeriesHistory(snapshot: typeof OBSERVATORY = OBSERVATORY): MarketSeriesPoint[] {
  return (snapshot.history ?? [])
    .map((row) => ({
      at: row.at,
      providers: typeof row.providers === "number" && Number.isFinite(row.providers) ? row.providers : null,
      payers: typeof row.payerAddresses7d === "number" && Number.isFinite(row.payerAddresses7d) ? row.payerAddresses7d : null,
      transfers7d: typeof row.transfers7d === "number" && Number.isFinite(row.transfers7d) ? row.transfers7d : null,
      incomeCountedUsd: typeof row.incomeCountedUsd === "number" && Number.isFinite(row.incomeCountedUsd) ? row.incomeCountedUsd : null,
      incomeNaiveUsd: typeof row.incomeNaiveUsd === "number" && Number.isFinite(row.incomeNaiveUsd) ? row.incomeNaiveUsd : null,
      top10Share: typeof row.top10Share === "number" && Number.isFinite(row.top10Share) ? row.top10Share : null,
    }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * The observatory's window line, exactly as the market tab carries it: "X of Y hosts … had a settlement
 * in the last N days". One function, so the admin copy cannot drift from the public line's arithmetic.
 */
export function observatoryWindowSpread(snapshot: typeof OBSERVATORY = OBSERVATORY): MarketData["windowSpread"] {
  const fraction = snapshot.providers > 0 ? snapshot.withTransfer / snapshot.providers : null;
  // The observatory capture is the same 2026-12-06 provider population as the probe's 5,113 probed hosts.
  const denominatorKind: MarketDenominatorKind = "probed";
  const window = `${snapshot.window} · captured ${snapshot.at}`;
  const pct = fraction === null ? null : formatPercent(fraction);
  const statement =
    `${formatInteger(snapshot.withTransfer)} of ${formatInteger(snapshot.providers)} hosts in the x402 Observatory's own capture on ` +
    `${snapshot.at} had a settlement in the last ${snapshot.window}` +
    (pct === null
      ? " (the capture states no provider denominator)"
      : ` (${pct} of ${formatInteger(snapshot.providers)} probed hosts · ${window})`);
  return {
    statement,
    asOf: snapshot.at,
    window: snapshot.window,
    n: snapshot.providers,
    share:
      fraction === null || pct === null
        ? null
        : { numerator: snapshot.withTransfer, denominator: snapshot.providers, denominatorKind, window, pct },
  };
}

export function buildMarket(now: number = Date.now()): MarketData {
  const detailReadOn = PRICED_PROVIDER_CAPTURE_DATE ?? PROVIDER_RESOURCES.source.capturedOn;
  return {
    readAt: new Date(now).toISOString(),
    sellers: {
      value: PAYEE_MARKET.totals.payees,
      asOf: PAYEE_MARKET.sources.payeeSweep.sweepDate ?? PAYEE_MARKET.sources.volume.captureAt,
      n: PAYEE_MARKET.join.joinedHosts,
    },
    hosts402: {
      value: PROVIDER_RESOURCES.distribution.pricedSellers,
      asOf: detailReadOn,
      n: PROVIDER_RESOURCES.population.providersInSource,
    },
    median: {
      p50Usd: PROVIDER_RESOURCES.distribution.p50Usd,
      p90Usd: PROVIDER_RESOURCES.distribution.p90Usd,
      asOf: detailReadOn,
      n: PROVIDER_RESOURCES.distribution.pricedSellers,
    },
    windowSpread: observatoryWindowSpread(),
    population: {
      measuredOn: MARKET_POPULATION.measuredOn,
      window: MARKET_POPULATION.window,
      probed: MARKET_POPULATION.probed,
      answered402: MARKET_POPULATION.answered402,
      realPayee: MARKET_POPULATION.realPayee,
      never402: MARKET_POPULATION.never402,
      null402: MARKET_POPULATION.null402,
      zeroAddresses: MARKET_POPULATION.zeroAddresses,
      definitions: MARKET_POPULATION.definitions,
      shares: MARKET_SHARES.map((share) => ({
        id: share.id,
        label: share.label,
        numerator: share.numerator,
        denominatorKind: share.denominatorKind,
        denominator: share.denominator,
        window: share.window,
        pct: share.pct,
      })),
    },
    series: marketSeriesHistory(),
  };
}

/** The market tab is a snapshot read (no network, no table), so the read is a pure build with a read time. */
export async function readMarket(now: number = Date.now()): Promise<MarketData> {
  return buildMarket(now);
}

/** The seller count's own source line, so the panel cannot show a number without its capture. */
export function sellerSourceLine(): string {
  const day = formatDay(PAYEE_MARKET.sources.payeeSweep.sweepDate);
  return `distinct payout payees across ${formatInteger(PAYEE_MARKET.totals.hosts)} hosts, from the payee sweep of ${day} joined to the ${PAYEE_MARKET.sources.volume.captureAt ?? "undated"} volume capture`;
}

/** The median's own unit line: a price in USDC is a dollar price, not a token amount. */
export function medianUnitLine(): string {
  return PROVIDER_RESOURCES.distribution.method;
}

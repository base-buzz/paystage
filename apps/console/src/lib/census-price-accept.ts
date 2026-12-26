/**
 * The census price field on 402board (#1705).
 *
 * The host sweep records two different numbers for the same host: the observatory's `pagePrice`
 * (its `cheapestUsd`, a listing's cheapest advertised call) and the `accepts[]` the host's own 402
 * returned. They are not the same claim, and the page must not present the advertised figure as the
 * price. This module reads the committed record and exposes the 402 accept as the quote, the page
 * figure as advertised, and the per-network prices separately.
 *
 * Everything here comes from `census-price-accept.generated.json`, written by
 * `scripts/gen-census-price-accept.mjs` from the committed 2026-12-19 sweep. The guard
 * `scripts/check-census-price-accept.mjs` re-derives every count from the same bytes.
 */
import generated from "@/lib/census-price-accept.generated.json";

export type CensusVerdict = "agrees" | "page-higher" | "page-lower" | "page-between";

export interface CensusPriceHost {
  host: string;
  advertisedUsd: number;
  quoteUsd: number;
  quoteNetwork: string | null;
  quoteAsset: string | null;
  verdict: CensusVerdict;
  acceptCount: number;
  networkCount: number;
}

export interface CensusNetworkPrice {
  network: string;
  minUsd: number;
  asset: string | null;
  acceptCount: number;
}

export interface CensusNetworkVaryingHost {
  host: string;
  advertisedUsd: number;
  networks: CensusNetworkPrice[];
}

export interface CensusPricePopulation {
  hostsWithBoth: number;
  agrees: number;
  differs: number;
  pageHigher: number;
  pageLower: number;
  pageBetween: number;
  pageZero: number;
  networkVarying: number;
  networks: number;
  accepts: number;
}

export interface CensusPriceRecord {
  schema: string;
  at: string | null;
  source: string | null;
  unit: string;
  labels: { advertised: string; quote: string };
  meanings: Record<CensusVerdict, string>;
  population: CensusPricePopulation;
  hosts: CensusPriceHost[];
  networkVarying: CensusNetworkVaryingHost[];
}

export const CENSUS_PRICE = generated as unknown as CensusPriceRecord;

/** The two labels the page must use: the page figure is advertised, the accept is the quote. */
export const ADVERTISED_LABEL = "advertised (observatory cheapest, not a quote)";
export const QUOTE_LABEL = "402 accept (what a payer is quoted)";

const count = new Intl.NumberFormat("en-US");
export const formatCensusPriceCount = (value: number): string => count.format(value);

/**
 * A dollar figure without inventing precision or losing a price: a sub-cent amount keeps its
 * significant digits, and an amount below a micro-dollar stays readable rather than rounding to $0.
 */
export function formatCensusUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "not known";
  if (value === 0) return "$0";
  /** Below a micro-dollar the decimal form is unreadable, so the exact value is written in scientific notation. */
  if (value < 1e-6) {
    const [mantissa, exponent] = value.toExponential(2).split("e");
    return `$${mantissa.replace(/\.?0+$/, "")}e${Number(exponent)}`;
  }
  if (value < 0.01) return `$${value.toFixed(9).replace(/0+$/, "").replace(/\.$/, "")}`;
  return `$${value.toFixed(2)}`;
}

/** The per-network price of the cheapest accept on a host, or null when the record has none. */
export function cheapestNetwork(row: CensusNetworkVaryingHost): CensusNetworkPrice | null {
  if (!Array.isArray(row.networks) || row.networks.length === 0) return null;
  return row.networks.reduce((best, entry) => (entry.minUsd < best.minUsd ? entry : best), row.networks[0]);
}

/**
 * The one sentence the field publishes: how many hosts hold both figures, how many differ, and how
 * many quote more than one price by network. The advertised figure is named as advertised, never a
 * quote.
 */
export function censusPriceSentence(record: CensusPriceRecord = CENSUS_PRICE): string {
  const p = record.population;
  return (
    `Of the ${formatCensusPriceCount(p.hostsWithBoth)} hosts that answered a 402 and also carry the observatory's advertised figure, ` +
    `${formatCensusPriceCount(p.agrees)} advertise an amount one of their accepts also quotes and ${formatCensusPriceCount(p.differs)} do not: ` +
    `${formatCensusPriceCount(p.pageHigher)} advertise more than every accept, ${formatCensusPriceCount(p.pageLower)} advertise less ` +
    `(${formatCensusPriceCount(p.pageZero)} advertise a $0 page figure), and ${formatCensusPriceCount(p.pageBetween)} advertise a figure between accepts ` +
    `that equals none of them. ${formatCensusPriceCount(p.networkVarying)} hosts quote more than one price across their accept networks. ` +
    `The advertised figure is the observatory's listed cheapest call, not a quote; the 402 accept is what a payer is quoted.`
  );
}

/** The page-higher outliers: the hosts whose advertised figure is far above every accept they quote. */
export function pageHigherOutliers(record: CensusPriceRecord = CENSUS_PRICE, limit = 8): CensusPriceHost[] {
  return record.hosts.filter((row) => row.verdict === "page-higher").slice(0, limit);
}

/** One line naming the widest gap between an advertised figure and the 402 quote. */
export function widestGapSentence(record: CensusPriceRecord = CENSUS_PRICE): string {
  const first = record.hosts[0];
  if (!first) return "No host advertises a figure its 402 does not quote.";
  return (
    `The widest gap is ${first.host}: the page advertises ${formatCensusUsd(first.advertisedUsd)}, ` +
    `the 402 quotes ${formatCensusUsd(first.quoteUsd)} on ${first.quoteNetwork ?? "an unrecorded network"}. ` +
    `The network column is a network id, not a price.`
  );
}

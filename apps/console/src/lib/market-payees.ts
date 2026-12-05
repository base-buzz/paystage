/**
 * The published payee-level market (#809 / R146).
 *
 * Every figure on `/market/payees` is read from `market-payees.generated.json`, which
 * `scripts/gen-market-payees.mjs` derives from two committed inputs: the #803 payee sweep (seller
 * identity) and the dated observatory volume capture (transfers and income). There is no network read
 * here and no second measurement: the page says where the numbers came from, and the guard re-derives
 * them from the same rows.
 *
 * The sentences below are the only path from the artefact to the page. In particular:
 *
 *   - the **zero address** is named as `no address` and its income is printed in an excluded block,
 *     never folded into a payee total and never ranked as a top earner;
 *   - the **top-two share** and the **largest payee's share** are printed as separate facts, because
 *     one dominant address is the market's shape and a top-two percentage can hide it;
 *   - the page states the **host count per payee**, so a 2-hostname seller and a 124-hostname seller
 *     are not confused with 126 sellers.
 */
import generated from "@/lib/market-payees.generated.json";

export interface PayeeMarketRow {
  address: string;
  hosts: number;
  transfers: number;
  incomeUsd: number;
}

export interface PayeeMarketFigure {
  address: string;
  hosts: number;
  transfers: number;
  incomeUsd: number;
  share: number;
}

export interface PayeeMarketRecord {
  schema: string;
  sources: {
    payeeSweep: {
      file: string;
      schema: string | null;
      sweepDate: string | null;
      hostsSwept: number | null;
      distinctPayeesAdvertised: number | null;
      sha256?: string;
    };
    volume: {
      file: string;
      schema: string | null;
      captureAt: string | null;
      captureFile: string | null;
      captureRows: number | null;
      sha256?: string;
    };
  };
  method: string;
  join: {
    sweptHosts: number;
    hostsWithVolume: number;
    joinedHosts: number;
    noAddressHosts: number;
    multiPayeeHosts: number;
    closed: boolean;
    rawTransfers: number;
    rawIncomeUsd: number;
  };
  totals: {
    payees: number;
    hosts: number;
    transfers: number;
    incomeUsd: number;
    hostsPerPayee: number | null;
  };
  concentration: {
    largest: PayeeMarketFigure | null;
    second: PayeeMarketFigure | null;
    topTwo: { addresses: string[]; transfers: number; share: number } | null;
  };
  noAddress: {
    hostsWithVolume: number;
    transfers: number;
    incomeUsd: number;
    causes: Record<string, number>;
    zeroAddress: {
      address: string;
      hosts: number;
      hostnames: { host: string; transfers: number; incomeUsd: number }[];
      transfers: number;
      incomeUsd: number;
    };
  };
  payees: PayeeMarketRow[];
}

export const PAYEE_MARKET = generated as unknown as PayeeMarketRecord;

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export function formatCount(value: number): string {
  return count.format(value);
}

export function formatUsd(value: number): string {
  return usd.format(value);
}

export function formatShare(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

/** Short address for a table cell; the full address stays in the title and the artefact. */
export function shortAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}…${address.slice(-4)}`;
}

/** The seller count and the sample it was measured on. A count without its denominator is a claim. */
export function payeeTotalSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const { totals, join, sources } = record;
  return (
    `${formatCount(totals.payees)} distinct payees carry measured volume on ${formatCount(join.joinedHosts)} of the ` +
    `${formatCount(join.sweptHosts)} hosts swept from the unpaid challenge on ${sources.payeeSweep.sweepDate ?? "an unstated date"}. ` +
    `${formatCount(totals.hostsPerPayee ?? 0)} hosts per payee on average: the market is counted per seller, not per listing. ` +
    `The sweep itself found ${formatCount(sources.payeeSweep.distinctPayeesAdvertised ?? 0)} distinct advertised payees; ` +
    `${formatCount(totals.payees)} of them are a host's primary payTo with a volume row, and the rest are secondary accepts ` +
    `whose host's volume is attributed once to the primary address.`
  );
}

/**
 * The concentration, said out loud. The top-two line is not enough on its own, so the page prints the
 * largest payee's share on its own line as well.
 */
export function topTwoSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const topTwo = record.concentration.topTwo;
  if (topTwo === null) return "No two payees could be compared, so no top-two concentration is stated.";
  const [first, second] = record.concentration.topTwo?.addresses ?? [];
  const firstRow = record.concentration.largest;
  const secondRow = record.concentration.second;
  return (
    `The top two payees hold ${formatShare(topTwo.share)} of all measured transfers — ` +
    `${formatCount(firstRow?.hosts ?? 0)} hostname${(firstRow?.hosts ?? 0) === 1 ? "" : "s"} at ${shortAddress(first)} and ` +
    `${formatCount(secondRow?.hosts ?? 0)} at ${shortAddress(second)}. ` +
    `A market where two addresses hold ${formatShare(topTwo.share)} is not a market of many sellers.`
  );
}

/** The largest payee's own line — the figure a top-two percentage can hide. */
export function largestPayeeSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const largest = record.concentration.largest;
  if (largest === null) return "No payee was measured, so no largest payee is stated.";
  return (
    `The largest payee alone — ${largest.address} — holds ${formatShare(largest.share)} of measured transfers on ` +
    `${formatCount(largest.hosts)} hostname${largest.hosts === 1 ? "" : "s"}, and ${formatUsd(largest.incomeUsd)} of measured income.`
  );
}

/**
 * The zero address, printed beside the totals rather than inside them. R146 found it carrying 100% of
 * the sample's income; that income is unattributed, and the sentence says so instead of ranking it.
 */
export function zeroAddressSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const zero = record.noAddress.zeroAddress;
  if (zero.hosts === 0) {
    return "No swept host published the zero address, so no income had to be removed as no-address.";
  }
  const names = zero.hostnames.map((row) => row.host).join(", ");
  return (
    `${formatCount(zero.hosts)} host${zero.hosts === 1 ? "" : "s"} published only the zero address (${names}): ` +
    `${formatUsd(zero.incomeUsd)} of income and ${formatCount(zero.transfers)} transfers. ` +
    `That is no address, not a seller, so it is in no payee total and no top-earner line — the zero address cannot appear as a payee.`
  );
}

/** The no-address block's remainder, so a reader can see what else left the totals. */
export function noAddressSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const { noAddress, join } = record;
  const others = noAddress.hostsWithVolume - noAddress.zeroAddress.hosts;
  return (
    `Beyond the zero address, ${formatCount(others)} hosts with volume carried no primary address; the whole no-address block is ` +
    `${formatCount(noAddress.hostsWithVolume)} of the ${formatCount(join.hostsWithVolume)} swept hosts with volume, ` +
    `${formatUsd(noAddress.incomeUsd)} of income in total, and every dollar of it is excluded from the payee total.`
  );
}

/** The market's own totals, after the no-address block has left them. */
export function marketTotalsSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  return (
    `The counted market is ${formatCount(record.totals.transfers)} de-duplicated transfers and ` +
    `${formatUsd(record.totals.incomeUsd)} of income across ${formatCount(record.totals.payees)} payees. ` +
    `Identical (transfers7d, income7dUsd, payers7d) observations on one payee's hostnames are one observation (R143), ` +
    `not extra volume; the host count still records every hostname.`
  );
}

export const PAYEE_MARKET_LIMITS = [
  "A payee is an address, not a host. The host count is published beside each payee because the directory lists routes, not sellers.",
  "The zero address means no address. Its hosts, transfers and income are reported in the no-address block and are in no total; it is never a seller and never a top earner.",
  "One host contributes its volume once, to its primary payTo. A host advertising several accepts is one attribution, not several.",
  "Volume is a 7-day observatory measurement, not x402 calls, and it is not the income total of the whole directory: only hosts with a readable primary payee are counted.",
] as const;

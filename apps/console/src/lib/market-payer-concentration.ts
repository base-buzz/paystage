/**
 * Read-side model for the per-payer concentration sample (#720).
 *
 * The figures are **not typed here**: `scripts/gen-market-payer-concentration.mjs` writes the committed
 * payer rows, and this module divides them. R73 found ax1 at 285 payers / 9.1% top / 47.4% top-ten
 * over six hours; the same three figures are now derived for the top apps from the committed bytes,
 * beside the per-seller transaction count, so a page cannot print a concentration it did not compute.
 *
 * The rules the formatters and guards enforce:
 *
 *  - a `not measured` app or chain renders **"not measured"**, never `0` and never `0.0%`;
 *  - a top-ten share is always a floor of the same total, so it cannot exceed 100% (the guard fails
 *    rather than clamping);
 *  - one payer gives a 100% top share and a 100% top-ten share;
 *  - a payout address shared by two hostnames is **one payee**, and the seller-row sum is reported
 *    beside the deduplicated one as a stated difference, not silently dropped.
 */

import PAYER_JSON from "@/lib/market-payer-concentration.generated.json";
import ADDRESSES_JSON from "@/lib/market-chain-split-addresses.json";
import type { ChainSplitSeller } from "@/lib/market-chain-split";

export const NOT_MEASURED = "not measured";

export type PayerRow = { transfers6h: number; valueAtomic: string };

export type PayerChainCell = {
  chain: string;
  chainName: string;
  address: string | null;
  asset: string | null;
  status: "measured" | "not measured";
  transfers6h: number | null;
  valueAtomic: string | null;
  valueUsd: number | null;
  reason: string | null;
};

export type PayerApp = {
  rank: number;
  host: string;
  name: string | null;
  aliasHosts: string[];
  income7dUsd: number;
  payoutAddress: string | null;
  status: "measured" | "not measured";
  reason: string | null;
  perChain: PayerChainCell[];
  payers6h: Record<string, PayerRow> | null;
  distinctPayers: number | null;
  topPayerShare: number | null;
  topTenShare: number | null;
  transfers6h: number | null;
  valueUsd: number | null;
};

export type PayerConcentration = {
  schema: string;
  generatedAt: string;
  capture: { at: string; file: string; sha256: string; rows: number };
  window: { label: string; seconds: number; fromIso: string; toIso: string; note: string };
  /** The typed window beside the label (#1059). */
  window_seconds: number;
  requestedWindow: { label: string; seconds: number };
  method: {
    source: string;
    unit: string;
    addressSource: string;
    chains: Record<string, { name: string; rpc: string }>;
  };
  sizing: Array<{
    chain: string;
    chainName: string;
    rpc: string;
    blockSeconds: number;
    blocksRequested: number;
    maxRangeBlocks: number | null;
    chosenBlocks: number | null;
    chosenWindowSeconds: number | null;
    chunks: number;
    reason: string | null;
  }>;
  sample: {
    requestedApps: number;
    measuredApps: number;
    notMeasuredApps: number;
    distinctPayers: number;
    transfers6h: number;
    measuredChains: string[];
    notMeasuredChains: string[];
  };
  apps: PayerApp[];
};

export const PAYER_CONCENTRATION = PAYER_JSON as unknown as PayerConcentration;

/** A share, to one decimal. Null is "not measured", never 0.0%. */
export function formatShare(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `${(value * 100).toFixed(1)}%`;
}

/** A count. Null is "not measured", never 0. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return value.toLocaleString("en-US");
}

/** Money, to the cent. Null is "not measured", never $0. */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The concentration of one app, from its payer rows. Null stays null. */
export function concentrationOf(
  payers: Record<string, PayerRow> | null | undefined,
): { distinctPayers: number | null; topPayerShare: number | null; topTenShare: number | null; transfers6h: number | null } {
  if (!payers) return { distinctPayers: null, topPayerShare: null, topTenShare: null, transfers6h: null };
  const counts = Object.values(payers)
    .map((row) => row.transfers6h)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => b - a);
  const transfers = counts.reduce((sum, count) => sum + count, 0);
  if (transfers <= 0) return { distinctPayers: counts.length, topPayerShare: null, topTenShare: null, transfers6h: 0 };
  const topTen = counts.slice(0, 10).reduce((sum, count) => sum + count, 0);
  return {
    distinctPayers: counts.length,
    topPayerShare: counts[0] / transfers,
    topTenShare: topTen / transfers,
    transfers6h: transfers,
  };
}

/** The sum of an app's atomic payer values, in dollars. Null stays null. */
export function payerValueUsd(payers: Record<string, PayerRow> | null | undefined): number | null {
  if (!payers) return null;
  let atomic = 0n;
  for (const row of Object.values(payers)) {
    if (!/^\d+$/.test(row.valueAtomic)) return null;
    atomic += BigInt(row.valueAtomic);
  }
  return Number(atomic) / 10 ** 6;
}

export type PayerAddressRow = {
  host: string;
  hosts: string[];
  payoutAddress: string | null;
  status: "measured" | "not measured";
  distinctPayers: number | null;
  topPayerShare: number | null;
  topTenShare: number | null;
  transfers6h: number | null;
  valueUsd: number | null;
  incomeUsd: number;
  before: { rows: number; transfers: number; incomeUsd: number };
  duplicate: { transfers: number; incomeUsd: number };
};

/** One row per payout address: a shared address is one payee, and `before` keeps the seller-row sum. */
export function dedupeByPayoutAddress(apps: readonly PayerApp[]): PayerAddressRow[] {
  const groups = new Map<string, PayerApp[]>();
  for (const app of apps) {
    const key = app.payoutAddress ? app.payoutAddress.toLowerCase() : `host:${app.host}`;
    const group = groups.get(key) ?? [];
    group.push(app);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const hosts = [...new Set(group.flatMap((app) => [app.host, ...(app.aliasHosts ?? [])]))];
    const counted = group.find((app) => app.status === "measured") ?? first;
    const measured = counted.status === "measured";
    const transfers = measured ? counted.transfers6h : null;
    const beforeTransfers = group.reduce((sum, app) => sum + (app.transfers6h ?? 0), 0);
    const beforeIncomeUsd = group.reduce((sum, app) => sum + (app.income7dUsd ?? 0), 0);
    const incomeUsd = Math.max(...group.map((app) => app.income7dUsd ?? 0));
    return {
      host: first.host,
      hosts,
      payoutAddress: first.payoutAddress,
      status: measured ? "measured" : "not measured",
      distinctPayers: measured ? counted.distinctPayers : null,
      topPayerShare: measured ? counted.topPayerShare : null,
      topTenShare: measured ? counted.topTenShare : null,
      transfers6h: transfers,
      valueUsd: measured ? payerValueUsd(counted.payers6h) : null,
      incomeUsd,
      before: { rows: group.length, transfers: beforeTransfers, incomeUsd: beforeIncomeUsd },
      duplicate: { transfers: beforeTransfers - (transfers ?? 0), incomeUsd: beforeIncomeUsd - incomeUsd },
    };
  });
}

/** The address map's chain entries for a host, or null when the committed source has no address. */
type AddressEntry = { host: string; chains: Array<{ chain: string; address: string; asset: string }> };
const ADDRESS_BY_HOST = new Map<string, AddressEntry>((ADDRESSES_JSON as { sellers: AddressEntry[] }).sellers.map((entry) => [entry.host, entry]));

export function addressForHost(host: string): AddressEntry | null {
  return ADDRESS_BY_HOST.get(host) ?? null;
}

export type DedupedSeller = ChainSplitSeller & {
  hosts: string[];
  duplicateIncomeUsd: number;
};

/**
 * #720's correction to the per-seller table: group rows by their committed payout address. A hostname
 * without a committed address is its own row, because we cannot claim it shares one.
 */
export function dedupeSellerRows(sellers: readonly ChainSplitSeller[]): DedupedSeller[] {
  const groups = new Map<string, ChainSplitSeller[]>();
  for (const seller of sellers) {
    const entry = addressForHost(seller.host);
    const key = entry ? entry.chains.map((chain) => `${chain.chain}:${chain.address.toLowerCase()}`).sort().join("|") : `host:${seller.host}`;
    const group = groups.get(key) ?? [];
    group.push(seller);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const income = Math.max(...group.map((seller) => seller.income7dUsd));
    const hosts = [...new Set(group.flatMap((seller) => [seller.host, ...(seller.aliasHosts ?? [])]))];
    return {
      ...first,
      hosts,
      income7dUsd: income,
      duplicateIncomeUsd: group.reduce((sum, seller) => sum + seller.income7dUsd, 0) - income,
    };
  });
}

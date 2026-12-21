/**
 * Read-side model for #1831 / R773: the shared-payee split.
 *
 * The committed artefact is written by `scripts/gen-shared-payee-split.mjs` and guarded by
 * `scripts/check-shared-payee-split.mjs`; this module only types and formats it. It never
 * recomputes an address inflow and never derives a payee set at request time.
 */
import generated from "@/lib/shared-payee-split.generated.json";

export interface SharedPayeeInflow {
  transfers: number;
  usd: number;
  addresses: string[];
}

export interface SharedPayeeSplitRow {
  host: string;
  name: string | null;
  payoutAddressShared: true;
  creditedIncome7dUsd: number;
  transfers7d: number;
  payers7d: number;
  challengePayees: string[];
  reportPayees: Array<{ address: string; network: string | null }> | null;
  payeeSet: string[];
  payeeSetBasis: "provider-report" | "challenge-probe" | "not-observed";
  ownChallengePayees: string[];
  reportOnlyPayees: string[];
  ownBasePayees: string[];
  ownBaseInflow: SharedPayeeInflow | null;
  sharedSetBaseAddresses: string[];
  sharedSetBaseInflow: SharedPayeeInflow | null;
  deltaUsd: number | null;
  ownInflowShareOfCredited: number | null;
}

export interface SharedPayeeSplitArtefact {
  schema: string;
  capturedOn: string;
  method: string;
  sources: {
    observatory: { source: string; capturedOn: string; totalProviders: number; sharedProviders: number; sha256?: string };
    sweep: { at: string; file: string; note: string; sha256?: string };
    report: { at: string; source: string; hostsCaptured: number; sha256?: string };
    inflow: { chain: string; window: Record<string, unknown> | null; asset: string; addresses: number; sha256?: string };
  };
  summary: {
    sharedProviders: number;
    withReportPayeeSet: number;
    withChallengePayeeSet: number;
    withNoObservedPayeeSet: number;
    withOwnBaseInflowMeasured: number;
    withSharedSetBaseInflowMeasured: number;
    withReportOnlyPayees: number;
    reportOnlyExample: string;
  };
  inflow: {
    window: Record<string, unknown> | null;
    rows: Array<{ address: string; incomingTransfers: number; incomingUsdc: number; distinctPayers: number }>;
  };
  rows: SharedPayeeSplitRow[];
}

export const SHARED_PAYEE_SPLIT = generated as unknown as SharedPayeeSplitArtefact;
export const SHARED_PAYEE_SPLIT_SUMMARY = SHARED_PAYEE_SPLIT.summary;
export const SHARED_PAYEE_SPLIT_ROWS = SHARED_PAYEE_SPLIT.rows;

export const SHARED_PAYEE_SPLIT_CAVEAT =
  "A shared provider's credited income is the observatory's shared payee set total, not the host's own revenue. Summing it across hosts would count the same payee set again. Inflow is Base USDC address inflow, not x402 revenue (R57/R262/R777).";

export function sharedProvider(host: string): SharedPayeeSplitRow | null {
  const key = host.trim().toLowerCase();
  return SHARED_PAYEE_SPLIT_ROWS.find((row) => row.host.toLowerCase() === key) ?? null;
}

export function topSharedProviders(limit = 30): SharedPayeeSplitRow[] {
  return SHARED_PAYEE_SPLIT_ROWS.slice(0, limit);
}

export function shortPayee(address: string): string {
  const clean = address.trim();
  if (clean.length <= 16) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-6)}`;
}

const COUNT = new Intl.NumberFormat("en-US");

export function formatCount(value: number): string {
  return COUNT.format(value);
}

export function formatUsd(value: number | null, digits = 4): string {
  if (value === null || !Number.isFinite(value)) return "not measured";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

export function formatShare(share: number | null): string {
  if (share === null || !Number.isFinite(share)) return "not measured";
  const pct = share * 100;
  if (pct > 0 && pct < 0.001) return "<0.001%";
  return `${pct.toFixed(pct >= 10 ? 1 : 3)}%`;
}


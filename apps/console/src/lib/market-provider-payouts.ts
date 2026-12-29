/**
 * Provider-report payout sets and daily Base income (#1798 / R728).
 *
 * `payoutAddressShared` here is derived from the actual `payoutAddresses` list in the observatory's
 * provider report, not copied from its inconsistent boolean flag (bitrefill was false while sharing
 * moonbeam's payout set). Income is counted once per overlapping payout address set — keyed by the set,
 * not by the single `payTo` — and the provider report's `incomeOnBase.days` (transfers + usdc per day)
 * is carried beside the income figure so a reader can see the daily Base series that a 7-day host total
 * hides.
 */
import generated from "@/lib/provider-payouts.generated.json";

export interface ProviderIncomeDay {
  day: string;
  transfers: number;
  usdc: number;
}

export interface ProviderPayoutHost {
  host: string;
  payoutAddressShared: boolean;
  upstreamPayoutAddressShared: boolean;
  flagMismatch: boolean;
  payoutAddresses: string[];
  income7dUsd: number | null;
  incomeOnBase: { days: ProviderIncomeDay[] };
}

export interface SharedPayoutGroup {
  hosts: string[];
  hostCount: number;
  sharedAddresses: string[];
  payoutSetKey: string;
  incomeHostSumUsd: number;
  incomeOnceUsd: number;
  duplicateUsd: number;
  incomeSpreadUsd: number;
  representativeHost: string | null;
  incomeOnBase: { days: ProviderIncomeDay[] };
}

export interface ProviderPayoutsRecord {
  schema: string;
  capturedAt: string | null;
  source: {
    operation?: string;
    report?: string;
    snapshot?: string;
    snapshotAt?: string;
    selection?: string;
  } | null;
  rule: string;
  population: { requested: number; captured: number; errors: number; hostsWithDays: number };
  payoutAddressShared: {
    derivedHosts: number;
    upstreamTrueHosts: number;
    mismatchCount: number;
    mismatches: { host: string; payoutAddressShared: boolean; upstreamPayoutAddressShared: boolean }[];
  };
  incomeTotals: {
    rawHostIncomeUsd: number;
    dedupedIncomeUsd: number;
    duplicateIncomeUsd: number;
    sharedHosts: number;
    sharedGroups: number;
  };
  hosts: ProviderPayoutHost[];
  sharedGroups: SharedPayoutGroup[];
}

export const PROVIDER_PAYOUTS = generated as unknown as ProviderPayoutsRecord;

export const PROVIDER_PAYOUT_RULE =
  "payoutAddressShared is derived from the provider report's payoutAddresses: a host is shared when any non-zero payout address in its set also appears on another captured host. Income is counted once for each overlapping payout address set, never once per host and never keyed by a single payTo; the provider report's incomeOnBase.days are the daily Base-USDC transfers and amount behind the income.";

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatPayoutCount(value: number): string {
  return count.format(value);
}

export function formatPayoutUsd(value: number): string {
  return usd.format(value);
}

export function shortPayoutAddress(address: string): string {
  return address.length <= 18 ? address : `${address.slice(0, 8)}…${address.slice(-6)}`;
}

export function sharedPayoutSummarySentence(record: ProviderPayoutsRecord = PROVIDER_PAYOUTS): string {
  const { incomeTotals: income, payoutAddressShared, population } = record;
  return (
    `Across ${formatPayoutCount(population.captured)} captured provider report${population.captured === 1 ? "" : "s"}, ` +
    `${formatPayoutCount(payoutAddressShared.derivedHosts)} host${payoutAddressShared.derivedHosts === 1 ? "" : "s"} derive ` +
    `payoutAddressShared: true from an overlapping payout address set (${formatPayoutCount(payoutAddressShared.mismatchCount)} ` +
    `upstream flag${payoutAddressShared.mismatchCount === 1 ? "" : "s"} corrected). Income summed over hosts is ` +
    `${formatPayoutUsd(income.rawHostIncomeUsd)}; counted once per shared payee set it is ${formatPayoutUsd(income.dedupedIncomeUsd)}, ` +
    `removing ${formatPayoutUsd(income.duplicateIncomeUsd)} of duplicate across ${formatPayoutCount(income.sharedGroups)} shared ` +
    `group${income.sharedGroups === 1 ? "" : "s"}.`
  );
}

export function sharedPayoutGroupSentence(group: SharedPayoutGroup): string {
  return (
    `${group.hosts.join(" and ")} share ${group.sharedAddresses.length} payout address${group.sharedAddresses.length === 1 ? "" : "es"}. ` +
    `Their host sum is ${formatPayoutUsd(group.incomeHostSumUsd)}; the shared payee set is counted once at ` +
    `${formatPayoutUsd(group.incomeOnceUsd)}, removing ${formatPayoutUsd(group.duplicateUsd)}.`
  );
}

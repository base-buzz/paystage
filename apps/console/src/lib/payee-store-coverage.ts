/**
 * Read-side model for the one-day payee store coverage panel on `/wallets` (#1553).
 *
 * The numbers are not typed here: `payee-store-coverage.generated.json` is the byte mirror of the
 * `store_coverage` block in `docs/state/payee-collection.json`, which in turn is measured from
 * `public.payee_observations`. This file only formats those bytes and names the two rules the panel
 * must state: an unknown source is absent from the table (report-only), and the five duplicated
 * addresses are explained rather than silently counted as extra coverage.
 */
import raw from "./payee-store-coverage.generated.json";

export interface PayeeStoreSourceCoverage {
  source: string;
  fields: string[];
  rows: number;
  addresses: number;
}

export interface PayeeStoreDuplicateAddress {
  address: string;
  rows: number;
  distinct_observations: number;
}

export interface PayeeStoreDuplicateCoverage {
  address_count: number;
  duplicate_groups: number;
  extra_rows: number;
  eth_getCode_extra_rows: number;
  first_seen_extra_rows: number;
  values_agree: boolean;
  addresses: PayeeStoreDuplicateAddress[];
  cause: string;
  note: string;
}

export interface PayeeStoreUnknownCoverage {
  stored_as_rows: boolean;
  label: string;
  policy: string;
  report_artifact: string;
  report_fetched: boolean;
  note: string;
}

export interface PayeeStoreCoverage {
  schema: string;
  row: number;
  source_row: number;
  measured_at: string;
  source: string;
  observed_at: { from: string; to: string; day: string; minutes: number };
  rows: number;
  distinct_observations: number;
  distinct_addresses: number;
  universe: {
    payees: number;
    evm_payees: number;
    non_evm_payees: number;
    evm_payees_covered: number;
    non_evm_skipped: number;
  };
  coverage_of_evm: string;
  sources: number;
  per_source: PayeeStoreSourceCoverage[];
  rows_per_address: Record<string, number>;
  distinct_sources_per_address: Record<string, number>;
  null_values: number;
  duplicates: PayeeStoreDuplicateCoverage;
  unknown: PayeeStoreUnknownCoverage;
}

export const PAYEE_STORE_COVERAGE = raw as PayeeStoreCoverage;

export const UNKNOWN_LABEL = "unknown = absent from the table, recorded only in the run report";

/** Thousands separators without depending on the host locale. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`not a finite count: ${String(value)}`);
  const rounded = Math.trunc(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** The row's display form: `2026-12-17 09:49Z` from an ISO timestamp, always UTC. */
export function formatUtcMinute(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`not a parseable date: ${iso}`);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}Z`
  );
}

/** `09:02:29` from an ISO timestamp, always UTC. */
export function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`not a parseable date: ${iso}`);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/**
 * The exact store-day line the row asks the page to publish:
 * "observations: 16,020 rows · 2,463 EVM payees (107 non-EVM skipped) · 7 sources · last 2026-12-17 09:49Z".
 */
export function storeCoverageLine(coverage: PayeeStoreCoverage = PAYEE_STORE_COVERAGE): string {
  const u = coverage.universe;
  return (
    `observations: ${formatCount(coverage.rows)} rows · ` +
    `${formatCount(u.evm_payees_covered)} EVM payees (${formatCount(u.non_evm_skipped)} non-EVM skipped) · ` +
    `${coverage.sources} sources · last ${formatUtcMinute(coverage.observed_at.to)}`
  );
}

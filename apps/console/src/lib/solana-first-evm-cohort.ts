/**
 * R604 / R588 / R631 — the EVM payees behind the 126 Solana-first hosts (#1643).
 *
 * Every figure is read from `solana-first-evm-cohort.generated.json`, which is re-derived by
 * `scripts/gen-solana-first-evm-cohort.mjs` from the committed captures:
 *   - R604: 7-day Base USDC inbound transfers to all 55 EVM payees;
 *   - R588: the 126 Solana-first hosts and the 70 that also advertise an eip155 payee;
 *   - R631: the dedicated payees' advertised-price match (recorded-path and all advertised);
 *   - R652: the three dedicated one-off outliers;
 *   - the shared-payee attribution for the 10 shared payees.
 *
 * The 10 shared payees carry volume that is never attributed to one Solana-first host. The 45
 * dedicated payees are the clean subset, and their 57.18 USDC is not x402 volume: only 1.544
 * USDC matches the recorded-path price and 3.089 USDC matches any advertised Base USDC price.
 */
import GENERATED from "@/lib/solana-first-evm-cohort.generated.json";

export interface CohortVolume {
  payees: number;
  active: number;
  transfers: number;
  usdc: number;
}

export interface CohortPayeeTotals {
  total: number;
  active: number;
  transfers: number;
  usdc: number;
  in_clean_pass_map: CohortVolume;
  not_in_clean_pass_map: CohortVolume;
}

export interface CohortPayeeRow {
  payee: string;
  hosts: string[];
  shared: boolean;
  candidate_hosts: string[];
  active: boolean;
  transfers: number;
  usdc: number;
  first_seen: string | null;
  last_seen: string | null;
}

export interface CohortOutlier {
  host: string;
  payee: string;
  usdc: number;
  advertised_usd: number | null;
  at: string | null;
  tx: string | null;
}

export interface SolanaFirstEvmCohort {
  schema: string;
  measured_at: string;
  window: {
    label: string;
    from_block: string;
    to_block: string;
    usdc: string;
    rpc: string;
  };
  hosts: {
    solana_first: number;
    with_evm_payee: number;
    solana_only: number;
    source: string;
    r588_source: string;
  };
  payees: CohortPayeeTotals;
  dedicated: CohortVolume & {
    price_match: {
      recorded_path: { transfers: number; usdc: number };
      any_advertised: { transfers: number; usdc: number };
      unmatched: { transfers: number; usdc: number };
      outliers: { transfers: number; usdc: number; transfers_list: CohortOutlier[] };
      note: string;
    };
  };
  shared: CohortVolume & {
    attribution: string;
    payees_list: Array<{
      payee: string;
      label: string | null;
      candidate_hosts: string[];
      active: boolean;
      transfers: number;
      usdc: number;
      last_seen: string | null;
    }>;
  };
  collection: {
    before: number;
    added: number;
    after: number;
    already_in_before: number;
    by_census_1626: number;
    in_clean_pass_map: number;
  };
  payees_list: CohortPayeeRow[];
  sources: Array<{ file: string; sha256: string }>;
}

export const SOLANA_FIRST_EVM_COHORT = GENERATED as unknown as SolanaFirstEvmCohort;

export const SOLANA_FIRST_EVM_COHORT_RULE =
  "A payee advertised by a Solana-first host is not automatically that host's x402 volume. The 10 shared payees carry transfers whose host is not named on chain and are never attributed to any single Solana-first host. A price match is a necessary condition, not proof the payment used x402.";

const COUNT = new Intl.NumberFormat("en-US");

export function formatCohortCount(value: number): string {
  return COUNT.format(value);
}

/** USDC from the artefact; 2 decimals for totals, 3 for the price-match split. */
export function formatCohortUsd(value: number, digits = 2): string {
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: digits === 2 ? 2 : 0,
    maximumFractionDigits: digits,
  });
}

/** Refuse a tampered or partial artefact before rendering a figure. */
export function assertSolanaFirstEvmCohort(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): void {
  const fail = (message: string): never => {
    throw new Error(`solana-first-evm-cohort: ${message}`);
  };
  if (record.schema !== "paystage-solana-first-evm-cohort/v1") fail(`unexpected schema ${String(record.schema)}`);
  if (record.payees.total !== record.payees_list.length) fail("payees.total does not reconcile to payees_list");
  if (record.dedicated.payees + record.shared.payees !== record.payees.total) fail("dedicated + shared payees != total");
  if (record.shared.payees !== record.shared.payees_list.length) fail("shared.payees does not reconcile to shared.payees_list");
  if (record.shared.attribution.length === 0) fail("the shared-payee attribution caveat is missing");
  if (Math.abs(record.dedicated.usdc + record.shared.usdc - record.payees.usdc) > 1e-6) {
    fail("dedicated + shared USDC != total USDC");
  }
  if (record.dedicated.active + record.shared.active !== record.payees.active) fail("dedicated + shared active != total active");
  if (record.dedicated.transfers + record.shared.transfers !== record.payees.transfers) {
    fail("dedicated + shared transfers != total transfers");
  }
  const matched = record.dedicated.price_match.any_advertised;
  const unmatched = record.dedicated.price_match.unmatched;
  if (matched.transfers + unmatched.transfers !== record.dedicated.transfers) {
    fail("matched + unmatched transfers != dedicated transfers");
  }
  if (Math.abs(matched.usdc + unmatched.usdc - record.dedicated.usdc) > 1e-4) {
    fail("matched + unmatched USDC != dedicated USDC");
  }
  const outliers = record.dedicated.price_match.outliers;
  if (outliers.transfers_list.length !== outliers.transfers) fail("outlier list length != outlier count");
  if (Math.abs(outliers.transfers_list.reduce((sum, row) => sum + row.usdc, 0) - outliers.usdc) > 1e-6) {
    fail("outlier amounts do not sum to the outlier total");
  }
  for (const row of record.payees_list) {
    if (row.shared && row.candidate_hosts.length < 2) fail(`shared payee ${row.payee} has fewer than two candidate hosts`);
    if (!row.shared && row.hosts.length < 1) fail(`dedicated payee ${row.payee} has no host`);
    if (row.active !== (row.transfers > 0)) fail(`payee ${row.payee} active flag does not match its transfers`);
  }
}

export function cohortHeadlineSentence(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): string {
  return (
    `${formatCohortCount(record.payees.active)} of ${formatCohortCount(record.payees.total)} EVM payees active · ` +
    `${formatCohortCount(record.payees.transfers)} transfers · ${formatCohortUsd(record.payees.usdc)} USDC · ` +
    `${record.window.label}`
  );
}

export function cohortCollectionSentence(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): string {
  const old = record.payees.in_clean_pass_map;
  const recent = record.payees.not_in_clean_pass_map;
  return (
    `${formatCohortCount(recent.active)} of the ${formatCohortCount(recent.payees)} payees outside the 2,570-address clean-pass map are active ` +
    `(${formatCohortCount(recent.transfers)} transfers / ${formatCohortUsd(recent.usdc)} USDC); ` +
    `${formatCohortCount(recent.payees)} new payees included. The 5 in the map carry ${formatCohortCount(old.transfers)} transfers / ` +
    `${formatCohortUsd(old.usdc)} USDC. ${formatCohortCount(record.collection.added)} of the 55 were missing from the ` +
    `${formatCohortCount(record.collection.before)}-address collection and are now included (${formatCohortCount(record.collection.before)} → ` +
    `${formatCohortCount(record.collection.after)}).`
  );
}

export function dedicatedSharedSentence(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): string {
  return (
    `Dedicated ${formatCohortCount(record.dedicated.payees)} payees: ${formatCohortCount(record.dedicated.active)} active, ` +
    `${formatCohortCount(record.dedicated.transfers)} transfers / ${formatCohortUsd(record.dedicated.usdc)} USDC. ` +
    `Shared ${formatCohortCount(record.shared.payees)} payees: ${formatCohortCount(record.shared.active)} active, ` +
    `${formatCohortCount(record.shared.transfers)} transfers / ${formatCohortUsd(record.shared.usdc)} USDC — ` +
    `shared payees are not attributed to any single Solana-first host.`
  );
}

export function dedicatedPriceMatchSentence(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): string {
  const match = record.dedicated.price_match;
  const outliers = match.outliers.transfers_list
    .map((row) => `${row.host} ${formatCohortUsd(row.usdc, 0)}${row.advertised_usd === null ? "" : ` vs ${row.advertised_usd}`}`)
    .join(", ");
  return (
    `The dedicated ${formatCohortUsd(record.dedicated.usdc)} USDC is not x402 at advertised prices: ` +
    `${formatCohortCount(match.recorded_path.transfers)} transfers / ${formatCohortUsd(match.recorded_path.usdc, 3)} USDC match the ` +
    `recorded-path price, ${formatCohortCount(match.any_advertised.transfers)} / ${formatCohortUsd(match.any_advertised.usdc, 3)} USDC ` +
    `match any advertised Base USDC price, and ${formatCohortCount(match.unmatched.transfers)} / ` +
    `${formatCohortUsd(match.unmatched.usdc, 3)} USDC match none. ` +
    `${formatCohortUsd(match.outliers.usdc, 0)} USDC is three one-off transfers (${outliers}). ` +
    `${formatCohortUsd(record.dedicated.usdc)} USDC is not published as x402 volume.`
  );
}

export function sharedPayeeSentence(record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): string {
  return (
    `Shared payees (${formatCohortCount(record.shared.payees)}): each address appears on two or more hosts; ` +
    `their ${formatCohortCount(record.shared.transfers)} transfers / ${formatCohortUsd(record.shared.usdc)} USDC are counted, ` +
    `never attributed to a single Solana-first host.`
  );
}

export function cohortPayeeRow(address: string, record: SolanaFirstEvmCohort = SOLANA_FIRST_EVM_COHORT): CohortPayeeRow | null {
  const clean = String(address ?? "").trim().toLowerCase();
  if (!clean) return null;
  return record.payees_list.find((row) => row.payee.toLowerCase() === clean) ?? null;
}

/** A payee's attribution line: a shared payee is never labelled with one Solana-first host. */
export function cohortPayeeAttribution(row: CohortPayeeRow): string {
  if (row.shared) {
    return `shared payee — not attributable to one host (${row.candidate_hosts.length} candidate hosts)`;
  }
  return `dedicated payee — ${row.hosts.join(", ")}`;
}

export function cohortPayeeVolumeSentence(row: CohortPayeeRow): string {
  const last = row.last_seen ?? "no Base USDC transfer in the window";
  return `${formatCohortCount(row.transfers)} transfers / ${formatCohortUsd(row.usdc)} USDC · last transfer ${last}`;
}

/** Reject a sentence that presents the dedicated inflow total as x402 volume. */
export function assertNotX402Volume(text: string): string {
  const cleaned = String(text);
  if (/57[.,]18[^.]*\bx402 volume\b/i.test(cleaned) && !/not (?:published as )?x402 volume/i.test(cleaned)) {
    throw new Error("solana-first-evm-cohort: 57.18 USDC may not be called x402 volume");
  }
  return cleaned;
}

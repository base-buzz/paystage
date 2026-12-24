/**
 * The 7-day Base payer cohort for the 260 organic sellers' 59 payees (#1501 / R445 / R447).
 *
 * This module reads the dated artifact `payee-cohorts.generated.json` (mirrored byte-for-byte
 * from ops `docs/state/payee-cohorts.json`). It types no figure: every count comes from the
 * artifact, and `assertPayeeCohortTraceable` refuses to render a row whose window, chain scope
 * or cohort arithmetic is missing or broken.
 *
 * Three sources sit beside each other and are never summed into one another:
 *   - the 7-day Base cohort (this artifact): Base USDC transfers and distinct wallets over
 *     2026-12-09T09:32:47Z → 2026-12-16T09:32:47Z, chain scope "Base only";
 *   - the 6-hour sample (#720 / #970 / #971): 10 apps on the measured EVM chains, capture
 *     2026-12-05 04:03–10:03 UTC;
 *   - the reported `payers7d` (observatory capture 2026-12-01): a multi-chain 7-day count from
 *     2026-12-01, shown per payee and never added to the Base wallet count.
 *
 * A wallet is an address, not a buyer or a person. A repeat wallet is a wallet that paid that
 * payee twice or more; the chain cannot say who is behind it, and this page never labels a
 * repeat wallet to the seller.
 */
import COHORT_JSON from "@/lib/payee-cohorts.generated.json";
import PAYER_JSON from "@/lib/market-payer-concentration.generated.json";
import type { PayerApp } from "@/lib/market-payer-concentration";

export type PayeeCohortRow = {
  payee: string;
  hosts: number;
  baseTransfers: number;
  basePayers: number;
  repeat: number;
  oneOff: number;
  highRepeat: number;
  top1Share: number | null;
  top10Share: number | null;
  reportedPayers7d: number;
  windowFrom: string;
  windowTo: string;
  chain: "base";
};

export type PayeeCohortArtifact = {
  schema: "payee-cohorts/v1";
  measuredAt: string;
  window: {
    label: "7 days";
    days: number;
    fromIso: string;
    toIso: string;
    fromBlock: number;
    toBlock: number;
    blocks: number;
    seconds: number;
    chain: "base";
    asset: "USDC";
    usdcContract: string;
    rpc: string[];
    blocksPerSecond: number;
    verifiedLabel: boolean;
  };
  scope: {
    population: string;
    hosts: number;
    hostsWithPayee: number;
    hostsWithoutPayee: number;
    payees: number;
    chain: "base";
    baseOnly: boolean;
    caveat: string;
  };
  source: {
    buyerList: { path: string; generatedAt: string | null; source: string | null };
    payeeSweep: { path: string; at: string | null; rows: number | null };
    reportedPayers7d: { path: string; captureDate: string; chainScope: string; windowLabel: string; total: number };
  };
  definitions: {
    transfer: string;
    repeat: string;
    oneOff: string;
    highRepeatMinTransfers: number;
    highRepeat: string;
    top1Share: string;
    top10Share: string;
    repeatedWalletAttribution: string;
  };
  summary: {
    payees: number;
    payeesWithActivity: number;
    payeesZero: number;
    baseTransfers: number;
    payeePayerSum: number;
    uniquePayers: number;
    crossPayeePayers: number;
    singlePayeePayers: number;
    crossPayeeTransfers: number;
    crossSellerWallets: number;
    singleSellerRepeatWallets: number;
    repeatPayers: number;
    oneOffPayers: number;
    highRepeatPayers: number;
    repeatSum: number;
    oneOffSum: number;
    highRepeatSum: number;
    medianPayersPerPayee: number | null;
    top1Over50Payees: number;
    top1Over25Payees: number;
    reportedPayers7d: number;
    reportedMissingHosts: number;
  };
  payees: PayeeCohortRow[];
};

export const PAYEE_COHORTS = COHORT_JSON as unknown as PayeeCohortArtifact;

export const COHORT_ARTEFACT = "apps/console/src/lib/payee-cohorts.generated.json";

export const SIX_HOUR_SAMPLE = {
  label: "6 hours",
  captureDate: "2026-12-05",
  windowFromIso: "2026-12-05T04:03:30.363Z",
  windowToIso: "2026-12-05T10:03:30.363Z",
  chainScope: "measured EVM chains",
  artefact: "apps/console/src/lib/market-payer-concentration.generated.json",
} as const;

export type SixHourSample = {
  host: string;
  distinctPayers: number;
  repeatWallets: number;
  oneOffWallets: number;
  transfers: number;
};

/** The 6-hour sample, keyed by lower-cased payout address, re-derived from its committed payer maps. */
export function sixHourSampleByPayee(): Record<string, SixHourSample> {
  const out: Record<string, SixHourSample> = {};
  for (const app of PAYER_JSON.apps as unknown as PayerApp[]) {
    const address = app.payoutAddress?.toLowerCase();
    if (!address || !app.payers6h) continue;
    const counts = Object.values(app.payers6h).map((payer) => payer.transfers6h);
    if (counts.length === 0) continue;
    out[address] = {
      host: app.host,
      distinctPayers: counts.length,
      repeatWallets: counts.filter((n) => n >= 2).length,
      oneOffWallets: counts.filter((n) => n === 1).length,
      transfers: counts.reduce((sum, n) => sum + n, 0),
    };
  }
  return out;
}

export function formatCohortCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatCohortShare(share: number | null): string {
  if (share === null) return "—";
  return `${(share * 100).toFixed(1)}%`;
}

export function shortCohortAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** The exact window/scope strings every 7-day Base figure must carry. */
export function cohortWindowLabel(artifact: PayeeCohortArtifact = PAYEE_COHORTS): string {
  return `${artifact.window.label} · Base only · ${artifact.window.fromIso} → ${artifact.window.toIso}`;
}

export function reportedPayersLabel(artifact: PayeeCohortArtifact = PAYEE_COHORTS): string {
  return `${artifact.source.reportedPayers7d.windowLabel} reported payers7d · ${artifact.source.reportedPayers7d.chainScope} · ${artifact.source.reportedPayers7d.captureDate}`;
}

/**
 * Refuse to render a cohort row without its window and Base-only chain scope, and refuse any
 * arithmetic that does not close. Throws (so the page fails rather than printing a bare number).
 */
export function assertPayeeCohortTraceable(
  rows: readonly PayeeCohortRow[],
  artifact: PayeeCohortArtifact = PAYEE_COHORTS,
): void {
  const fail = (message: string): never => {
    throw new Error(`payee-cohorts: ${message}`);
  };
  if (artifact.schema !== "payee-cohorts/v1") fail(`unexpected schema ${String(artifact.schema)}`);
  if (artifact.window.label !== "7 days") fail(`window label is ${String(artifact.window.label)}, expected 7 days`);
  if (artifact.window.chain !== "base") fail(`window chain is ${String(artifact.window.chain)}, expected base`);
  if (!artifact.window.fromIso || !artifact.window.toIso) fail("the window has no from/to date");
  if (artifact.scope.chain !== "base" || artifact.scope.baseOnly !== true) fail("the scope is not Base only");
  if (!/base[- ]only/i.test(artifact.scope.caveat)) fail("the caveat does not state the Base-only scope");
  if (!/wallets?.*not buyers|wallets are addresses, not buyers/i.test(artifact.scope.caveat)) {
    fail("the caveat does not say wallets, not buyers");
  }
  if (/seller'?s own\s+traffic|own\s+traffic/i.test(artifact.scope.caveat)) {
    fail("the caveat attributes a repeat wallet to the seller");
  }
  if (rows.length !== artifact.scope.payees) fail(`${rows.length} rows rendered but scope says ${artifact.scope.payees} payees`);
  for (const row of rows) {
    const id = row.payee;
    if (row.chain !== "base") fail(`${id}: chain ${String(row.chain)} is not base`);
    if (row.windowFrom !== artifact.window.fromIso || row.windowTo !== artifact.window.toIso) {
      fail(`${id}: row window does not match the artefact window`);
    }
    if (!Number.isInteger(row.hosts) || row.hosts < 1) fail(`${id}: hosts is not a positive integer`);
    for (const field of ["baseTransfers", "basePayers", "repeat", "oneOff", "highRepeat", "reportedPayers7d"] as const) {
      if (!Number.isInteger(row[field]) || row[field] < 0) fail(`${id}: ${field} is not a non-negative integer`);
    }
    if (row.repeat + row.oneOff !== row.basePayers) fail(`${id}: repeat + oneOff != basePayers`);
    if (row.highRepeat > row.repeat) fail(`${id}: highRepeat > repeat`);
    if (row.baseTransfers === 0) {
      if (row.basePayers !== 0 || row.repeat !== 0 || row.oneOff !== 0 || row.highRepeat !== 0) {
        fail(`${id}: zero transfers but non-zero cohorts`);
      }
      if (row.top1Share !== null || row.top10Share !== null) fail(`${id}: zero transfers must not print a top share`);
    } else {
      if (row.basePayers < 1) fail(`${id}: transfers with zero payers`);
      const top1 = row.top1Share;
      const top10 = row.top10Share;
      if (top1 === null || top10 === null) {
        fail(`${id}: active payee without top shares`);
      } else {
        if (!(top1 >= 0 && top1 <= 1) || !(top10 >= 0 && top10 <= 1)) fail(`${id}: top shares outside [0,1]`);
        if (top1 > top10 + 1e-9) fail(`${id}: top1Share > top10Share`);
      }
    }
  }
}

/** Summary read from the JSON, reconciled against the rendered rows before it is printed. */
export function payeeCohortSummary(rows: readonly PayeeCohortRow[], artifact: PayeeCohortArtifact = PAYEE_COHORTS) {
  assertPayeeCohortTraceable(rows, artifact);
  const baseTransfers = rows.reduce((sum, row) => sum + row.baseTransfers, 0);
  const payeePayerSum = rows.reduce((sum, row) => sum + row.basePayers, 0);
  const reportedPayers7d = rows.reduce((sum, row) => sum + row.reportedPayers7d, 0);
  if (artifact.summary.baseTransfers !== baseTransfers) throw new Error("payee-cohorts: summary.baseTransfers does not reconcile to rows");
  if (artifact.summary.payeePayerSum !== payeePayerSum) throw new Error("payee-cohorts: summary.payeePayerSum does not reconcile to rows");
  if (artifact.summary.reportedPayers7d !== reportedPayers7d) throw new Error("payee-cohorts: summary.reportedPayers7d does not reconcile to rows");
  if (artifact.summary.payees !== rows.length) throw new Error("payee-cohorts: summary.payees does not reconcile to rows");
  return artifact.summary;
}

/** A payee whose Base wallets are at least this share one-off is the retail-shaped end (#1808). */
export const RETAIL_ONE_OFF_SHARE = 0.7;
export const CONCENTRATION_TOP_PAYEES = 10;

export type PayeeCohortConcentration = {
  totalTransfers: number;
  topPayees: number;
  topTransfers: number;
  topShare: number;
  topPayee: {
    payee: string;
    hosts: number;
    transfers: number;
    share: number;
    wallets: number;
    transfersPerWallet: number | null;
  } | null;
  retail: {
    oneOffShareThreshold: number;
    payees: number;
    wallets: number;
    transfers: number;
    share: number;
  };
};

/**
 * Derive the #1808 concentration read from the same 7-day Base rows: the top ten payees' share
 * of all transfers, the single largest payee's share and transfers-per-wallet, and the
 * retail-shaped tail (payees whose wallets are at least 70% one-off). Works on the artifact's
 * rows only, so the figures cannot drift from the table they sit above.
 */
export function payeeCohortConcentration(
  rows: readonly PayeeCohortRow[],
  artifact: PayeeCohortArtifact = PAYEE_COHORTS,
): PayeeCohortConcentration {
  assertPayeeCohortTraceable(rows, artifact);
  const totalTransfers = rows.reduce((sum, row) => sum + row.baseTransfers, 0);
  const ranked = [...rows].sort((a, b) => b.baseTransfers - a.baseTransfers || a.payee.localeCompare(b.payee));
  const topPayees = Math.min(CONCENTRATION_TOP_PAYEES, ranked.length);
  const topTransfers = ranked.slice(0, topPayees).reduce((sum, row) => sum + row.baseTransfers, 0);
  const first = ranked[0] ?? null;
  const topPayee = first && totalTransfers > 0
    ? {
        payee: first.payee,
        hosts: first.hosts,
        transfers: first.baseTransfers,
        share: first.baseTransfers / totalTransfers,
        wallets: first.basePayers,
        transfersPerWallet: first.basePayers > 0 ? first.baseTransfers / first.basePayers : null,
      }
    : null;
  const retailRows = rows.filter(
    (row) => row.baseTransfers > 0 && row.basePayers > 0 && row.oneOff * 10 >= row.basePayers * 7,
  );
  const retailTransfers = retailRows.reduce((sum, row) => sum + row.baseTransfers, 0);
  return {
    totalTransfers,
    topPayees,
    topTransfers,
    topShare: totalTransfers > 0 ? topTransfers / totalTransfers : 0,
    topPayee,
    retail: {
      oneOffShareThreshold: RETAIL_ONE_OFF_SHARE,
      payees: retailRows.length,
      wallets: retailRows.reduce((sum, row) => sum + row.basePayers, 0),
      transfers: retailTransfers,
      share: totalTransfers > 0 ? retailTransfers / totalTransfers : 0,
    },
  };
}

export function formatTransfersPerWallet(transfers: number, wallets: number): string {
  if (!Number.isFinite(transfers) || !Number.isFinite(wallets) || wallets <= 0) return "—";
  const value = transfers / wallets;
  return value >= 100 ? formatCohortCount(Math.round(value)) : value.toFixed(1);
}

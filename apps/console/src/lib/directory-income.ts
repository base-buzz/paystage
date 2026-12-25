import payload from "@/lib/directory-income.json";

/**
 * R394's directory-income table (#1288) plus R401's payer overlap and concentration read (#1314):
 * six paid x402 directories, the USDC that reached each host's decoded 402 payTo in one seven-day Base-mainnet
 * window, and what the payer wallets behind those transfers do across the six.
 *
 * The figures live in `directory-income.json` because every number on 402board must come from an artefact rather
 * than a literal in a component (`check-board-numbers.mjs`). This module derives the totals from the rows, so the
 * table, the total line and the overlap sentence cannot drift from one another.
 */
export interface DirectoryIncomeRow {
  host: string;
  howItCharges: string;
  payTo: string;
  transfers7d: number;
  payers7d: number;
  /** Of this row's payers, how many also paid at least one other directory in the same window. */
  payersInMoreThanOneDirectory: number;
  /** Share of this row's USDC paid by its single largest payer wallet, as a whole percent. */
  topPayerSharePct: number;
  /** True when one of this row's payer addresses equals the host's own payTo. */
  selfPayment: boolean;
  selfPaymentUsd?: number;
  selfPaymentTransfers?: number;
  usdc: number;
}

export interface DirectoryIncomeOverlap {
  source: string;
  /** Distinct payer wallets across all six directories; less than the sum of per-row payers. */
  distinctPayers: number;
  /** Sum of the per-row payer counts (a wallet paid to several directories is counted once per directory). */
  payerDirectoryAppearances: number;
  /** Distinct wallets that appear in more than one directory. */
  payersInMoreThanOneDirectory: number;
  /** payerDirectoryAppearances - distinctPayers: extra directory links beyond each wallet's first. */
  repeatLinks: number;
  multiDirectoryTotalUsd: number;
  largestMultiDirectoryPayerUsd: number;
  noWalletPaysAllSix: boolean;
}

export interface DirectoryIncome {
  schema: string;
  source: string;
  asOf: string;
  window: {
    days: number;
    start: string;
    end: string;
    blocks: number;
  };
  network: string;
  asset: string;
  measurement: string;
  overlap: DirectoryIncomeOverlap;
  caveats: string[];
  directories: DirectoryIncomeRow[];
}

export interface DirectoryIncomeTotals {
  directories: number;
  transfers: number;
  usdc: number;
  allPaid: boolean;
  /** Sum of the per-row payer counts; not the distinct count (see `overlap.distinctPayers`). */
  payerDirectoryAppearances: number;
  /** Sum of the per-row "payers >1 directory" counts; a wallet can appear in several rows. */
  multiDirectoryPayerAppearances: number;
  /** Number of rows carrying a self-payment flag. */
  selfPayments: number;
  selfPaymentUsd: number;
}

export const DIRECTORY_INCOME = payload as DirectoryIncome;

/** Sums are integer cents, so 1.96 + 37.00 + … + 65.53 cannot render as 155.27999999999997. */
export function directoryIncomeTotals(data: DirectoryIncome = DIRECTORY_INCOME): DirectoryIncomeTotals {
  const cents = data.directories.reduce((sum, row) => sum + Math.round(row.usdc * 100), 0);
  const selfPaymentCents = data.directories.reduce(
    (sum, row) => sum + (row.selfPayment ? Math.round((row.selfPaymentUsd ?? 0) * 100) : 0),
    0,
  );
  return {
    directories: data.directories.length,
    transfers: data.directories.reduce((sum, row) => sum + row.transfers7d, 0),
    usdc: cents / 100,
    allPaid: data.directories.length > 0 && data.directories.every((row) => row.usdc > 0),
    payerDirectoryAppearances: data.directories.reduce((sum, row) => sum + row.payers7d, 0),
    multiDirectoryPayerAppearances: data.directories.reduce(
      (sum, row) => sum + row.payersInMoreThanOneDirectory,
      0,
    ),
    selfPayments: data.directories.filter((row) => row.selfPayment).length,
    selfPaymentUsd: selfPaymentCents / 100,
  };
}

/** The rows whose self-payment flag is set. */
export function selfPaymentRows(data: DirectoryIncome = DIRECTORY_INCOME): DirectoryIncomeRow[] {
  return data.directories.filter((row) => row.selfPayment);
}

/** The date part of an ISO timestamp, as the page prints it beside the table. */
export function incomeDate(iso: string = DIRECTORY_INCOME.asOf): string {
  return iso.slice(0, 10);
}

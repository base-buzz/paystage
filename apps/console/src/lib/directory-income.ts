import payload from "@/lib/directory-income.json";

/**
 * R394's directory-income table (#1288): six paid x402 directories, and the USDC that reached each host's decoded
 * 402 payTo in one seven-day Base-mainnet window.
 *
 * The figures live in `directory-income.json` because every number on 402board must come from an artefact rather
 * than a literal in a component (`check-board-numbers.mjs`). This module derives the totals from the rows, so the
 * table, the total line and the "all six were paid" statement cannot drift from one another.
 */
export interface DirectoryIncomeRow {
  host: string;
  howItCharges: string;
  payTo: string;
  transfers: number;
  payers: number;
  usdc: number;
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
  caveats: string[];
  directories: DirectoryIncomeRow[];
}

export interface DirectoryIncomeTotals {
  directories: number;
  transfers: number;
  usdc: number;
  allPaid: boolean;
}

export const DIRECTORY_INCOME = payload as DirectoryIncome;

/** Sums are integer cents, so 1.96 + 37.00 + … + 65.53 cannot render as 155.27999999999997. */
export function directoryIncomeTotals(data: DirectoryIncome = DIRECTORY_INCOME): DirectoryIncomeTotals {
  const cents = data.directories.reduce((sum, row) => sum + Math.round(row.usdc * 100), 0);
  return {
    directories: data.directories.length,
    transfers: data.directories.reduce((sum, row) => sum + row.transfers, 0),
    usdc: cents / 100,
    allPaid: data.directories.length > 0 && data.directories.every((row) => row.usdc > 0),
  };
}

/** The date part of an ISO timestamp, as the page prints it beside the table. */
export function incomeDate(iso: string = DIRECTORY_INCOME.asOf): string {
  return iso.slice(0, 10);
}

/**
 * #1696 — payee receipts are not API sales.
 *
 * The observatory's `income7dUsd` is **all USDC received by the payout address on Base over seven days, whatever
 * the source** (R638, 2026-12-19). Its own `largeValueAddress: true` flag marks an address that averages over
 * $20,000 per payer — "a treasury, exchange or trading address, not API sales". `developers.ethos.network` is
 * the case that moved the number: $391,432.94 (39.6% of the 2026-12-16 counted income $988,248) is one
 * Safe-to-Safe treasury transfer of $391,432.90 (3-of-5 Safe `0x26a866…` via SafeRelayExecutor `0x781388…` to
 * the 2-of-3 payee Safe `0x7A20…`, 2026-12-15T00:01:27Z) plus 47 x402-scale transfers totalling $0.042195;
 * x402-list's 30-day figure is $0.161 over 161 transactions (max settlement $0.001).
 *
 * This module is the pure classifier both the before-payload record and the market rankings read, so a
 * treasury-Safe host and an ordinary seller host cannot be summed into one "sales" number.
 */

export const INCOME_CLASSIFICATION_RULE = "largeValueAddress-exclusion";
export const LARGE_VALUE_THRESHOLD_USD_PER_PAYER = 20000;

/** The observatory's own sentence, read 2026-12-19 (rule 28: quote the owner, keep the date). */
export const LARGE_VALUE_ADDRESS_SOURCE = "https://logicnodes.io/observatory/p/developers.ethos.network";
export const LARGE_VALUE_ADDRESS_READ_AT = "2026-12-19";
export const LARGE_VALUE_ADDRESS_SENTENCE =
  "averages over $20,000 per payer: a treasury, exchange or trading address, not API sales";

export const PAYEE_RECEIPTS_LABEL = "Payee receipts";
export const API_SALES_LABEL = "API sales";

export const PAYEE_RECEIPTS_DEFINITION =
  "Payee receipts: all USDC received by the payout address on Base over 7 days, whatever the source — the " +
  "observatory's income7dUsd, including treasury transfers.";

export const API_SALES_DEFINITION =
  "API sales: x402-scale receipts from API calls; excludes largeValueAddress: true payees' large treasury " +
  "transfers (a treasury, exchange or trading address averaging over $20,000 per payer is not API sales).";

export interface IncomeRow {
  host: string;
  income7dUsd: number;
  transfers7d: number;
  payers7d: number;
  largeValueAddress?: boolean;
  /** The measured x402-scale portion when a treasury payee's small transfers were classified (R638). */
  apiSales7dUsd?: number;
  /** The measured treasury/Safe transfer portion when a large-value payee was classified. */
  treasuryTransfer7dUsd?: number;
}

export type IncomeRowClass = "treasury-receipts-not-api-sales" | "seller-api-sales";

export interface ClassifiedIncomeRow extends IncomeRow {
  incomeClass: IncomeRowClass;
  payeeReceiptsUsd: number;
  apiSalesUsd: number;
  treasuryTransferUsd: number;
}

export interface IncomeClassificationTotals {
  rows: ClassifiedIncomeRow[];
  /** Ordinary seller hosts: receipts and API sales are the same number. */
  sellerRows: ClassifiedIncomeRow[];
  /** `largeValueAddress: true` payees: receipts include the treasury transfer; the host is not an API seller. */
  largeValueRows: ClassifiedIncomeRow[];
  payeeReceiptsUsd: number;
  apiSalesUsd: number;
  treasuryReceiptsUsd: number;
  largeValueShareOfReceiptsPct: number | null;
}

const finite = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Split provider income rows into **payee receipts** (all USDC to the payout address) and **API sales**
 * (x402-scale receipts; a `largeValueAddress: true` payee contributes no host-level sales figure unless its
 * small-transfer total was measured, in which case only that small total is sales).
 *
 * Pure and total: no clock, network or formatting. The fixture in the tests passes a treasury-Safe host
 * (`developers.ethos.network`) and a seller host, and requires the two totals to stay apart.
 */
export function classifyIncomeRows(rows: readonly IncomeRow[] = []): IncomeClassificationTotals {
  if (!Array.isArray(rows)) throw new TypeError("classifyIncomeRows: rows must be an array");
  const classified: ClassifiedIncomeRow[] = rows.map((row) => {
    const receipts = finite(row.income7dUsd);
    const largeValue = row.largeValueAddress === true;
    const apiSales = largeValue ? Math.max(0, finite(row.apiSales7dUsd)) : receipts;
    const treasury = largeValue
      ? Math.max(0, finite(row.treasuryTransfer7dUsd ?? receipts - apiSales))
      : 0;
    return {
      ...row,
      largeValueAddress: largeValue,
      incomeClass: largeValue ? "treasury-receipts-not-api-sales" : "seller-api-sales",
      payeeReceiptsUsd: receipts,
      apiSalesUsd: apiSales,
      treasuryTransferUsd: treasury,
    };
  });
  const sellerRows = classified.filter((row) => row.incomeClass === "seller-api-sales");
  const largeValueRows = classified.filter((row) => row.incomeClass === "treasury-receipts-not-api-sales");
  const payeeReceiptsUsd = classified.reduce((sum, row) => sum + row.payeeReceiptsUsd, 0);
  const apiSalesUsd = classified.reduce((sum, row) => sum + row.apiSalesUsd, 0);
  const treasuryReceiptsUsd = classified.reduce((sum, row) => sum + row.treasuryTransferUsd, 0);
  return {
    rows: classified,
    sellerRows,
    largeValueRows,
    payeeReceiptsUsd,
    apiSalesUsd,
    treasuryReceiptsUsd,
    largeValueShareOfReceiptsPct: payeeReceiptsUsd > 0 ? (treasuryReceiptsUsd / payeeReceiptsUsd) * 100 : null,
  };
}

/** True when an `income7dUsd` row is a treasury/exchange/trading address rather than an API seller. */
export function isLargeValuePayee(row: Pick<IncomeRow, "largeValueAddress">): boolean {
  return row.largeValueAddress === true;
}

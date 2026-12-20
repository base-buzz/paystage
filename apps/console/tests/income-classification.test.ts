import { describe, expect, it } from "vitest";

import { classifyIncomeRows, isLargeValuePayee } from "@/lib/income-classification";

/**
 * #1696 / R638 — a fixture with a treasury-Safe host and a seller host separates payee receipts from API sales.
 *
 * `developers.ethos.network` is the treasury-Safe host: the observatory flags its payee `largeValueAddress: true`
 * because its income averages over $20,000 per payer. R638 measured $391,432.94 of receipts = one Safe-to-Safe
 * treasury transfer of $391,432.90 (3-of-5 Safe 0x26a866… via SafeRelayExecutor 0x781388… to the 2-of-3 payee Safe
 * 0x7A20…) plus 47 x402-scale transfers totalling $0.042195. The seller host is an ordinary x402 host whose
 * receipts are its API sales.
 */
const TREASURY_SAFE_HOST = {
  host: "developers.ethos.network",
  income7dUsd: 391432.942195,
  transfers7d: 47,
  payers7d: 9,
  largeValueAddress: true,
  apiSales7dUsd: 0.042195,
  treasuryTransfer7dUsd: 391432.9,
} as const;

const SELLER_HOST = {
  host: "ax1-new.vercel.app",
  income7dUsd: 17797.071381,
  transfers7d: 968204,
  payers7d: 1184,
  largeValueAddress: false,
} as const;

describe("#1696 a treasury-Safe host and a seller host separate payee receipts from API sales", () => {
  const split = classifyIncomeRows([TREASURY_SAFE_HOST, SELLER_HOST]);

  it("classifies the largeValueAddress: true host as treasury receipts, not an API seller", () => {
    expect(isLargeValuePayee(TREASURY_SAFE_HOST)).toBe(true);
    expect(isLargeValuePayee(SELLER_HOST)).toBe(false);
    expect(split.largeValueRows.map((row) => row.host)).toEqual(["developers.ethos.network"]);
    expect(split.sellerRows.map((row) => row.host)).toEqual(["ax1-new.vercel.app"]);
    const treasury = split.largeValueRows[0];
    expect(treasury.incomeClass).toBe("treasury-receipts-not-api-sales");
    expect(treasury.payeeReceiptsUsd).toBeCloseTo(391432.942195, 6);
    expect(treasury.treasuryTransferUsd).toBeCloseTo(391432.9, 2);
    expect(treasury.apiSalesUsd).toBeCloseTo(0.042195, 6);
    expect(treasury.treasuryTransferUsd + treasury.apiSalesUsd).toBeCloseTo(treasury.payeeReceiptsUsd, 6);
  });

  it("keeps the seller host's receipts as its API sales", () => {
    const seller = split.sellerRows[0];
    expect(seller.incomeClass).toBe("seller-api-sales");
    expect(seller.payeeReceiptsUsd).toBeCloseTo(17797.071381, 6);
    expect(seller.apiSalesUsd).toBeCloseTo(17797.071381, 6);
    expect(seller.treasuryTransferUsd).toBe(0);
  });

  it("totals receipts and API sales separately rather than summing the treasury transfer into sales", () => {
    expect(split.payeeReceiptsUsd).toBeCloseTo(391432.942195 + 17797.071381, 6);
    expect(split.treasuryReceiptsUsd).toBeCloseTo(391432.9, 2);
    expect(split.apiSalesUsd).toBeCloseTo(0.042195 + 17797.071381, 6);
    expect(split.payeeReceiptsUsd - split.apiSalesUsd).toBeCloseTo(391432.9, 2);
    expect(split.apiSalesUsd).toBeLessThan(split.payeeReceiptsUsd);
    expect(split.largeValueShareOfReceiptsPct).toBeGreaterThan(90);
  });

  it("treats a largeValueAddress host with no measured x402 sales as zero API sales, never its receipts", () => {
    const unmeasured = classifyIncomeRows([
      {
        host: "treasury-only.example",
        income7dUsd: 50000,
        transfers7d: 1,
        payers7d: 1,
        largeValueAddress: true,
      },
    ]);
    expect(unmeasured.largeValueRows[0].payeeReceiptsUsd).toBe(50000);
    expect(unmeasured.largeValueRows[0].apiSalesUsd).toBe(0);
    expect(unmeasured.apiSalesUsd).toBe(0);
    expect(unmeasured.treasuryReceiptsUsd).toBe(50000);
  });
});

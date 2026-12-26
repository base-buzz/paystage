import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChainSplitPage from "@/app/market/chain-split/page";

import {
  NOT_MEASURED,
  PAYER_CONCENTRATION,
  concentrationOf,
  dedupeByPayoutAddress,
  dedupeSellerRows,
  formatShare,
  type PayerApp,
} from "@/lib/market-payer-concentration";
import { LATEST } from "@/lib/market-chain-split";

/**
 * #720 — the concentration figures are divisions of committed payer rows, and the dedupe is a
 * revenue claim, not a formatting preference. These tests pin the three rules a page could quietly
 * break: a share above its denominator, a single payer that is not 100%, and a dedupe that does not
 * move the total in the direction it says.
 */
describe("per-payer concentration", () => {
  const payerRows = (counts: number[]) =>
    Object.fromEntries(counts.map((transfers, index) => [`0x${String(index + 1).padStart(40, "0")}`, { transfers6h: transfers, valueAtomic: "1000000" }]));

  it("gives a single payer 100% top-payer and 100% top-ten share", () => {
    const shares = concentrationOf(payerRows([42]));
    expect(shares.distinctPayers).toBe(1);
    expect(shares.topPayerShare).toBe(1);
    expect(shares.topTenShare).toBe(1);
    expect(formatShare(shares.topPayerShare)).toBe("100.0%");
    expect(formatShare(shares.topTenShare)).toBe("100.0%");
  });

  it("cannot report a top-ten share above 100% when there are more than ten payers", () => {
    const shares = concentrationOf(payerRows([100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 5, 4, 3, 2, 1]));
    expect(shares.topTenShare).toBeLessThanOrEqual(1);
    expect(shares.topPayerShare).toBeLessThanOrEqual(1);
    expect(shares.topTenShare).toBeGreaterThanOrEqual(shares.topPayerShare as number);
    expect(formatShare(shares.topTenShare)).not.toBe("100.1%");
  });

  it("keeps an unmeasured app at not measured, never zero", () => {
    const shares = concentrationOf(null);
    expect(shares.distinctPayers).toBeNull();
    expect(shares.topPayerShare).toBeNull();
    expect(shares.topTenShare).toBeNull();
    expect(formatShare(shares.topPayerShare)).toBe(NOT_MEASURED);
  });

  it("publishes a committed sample whose shares all re-derive and stay within the total", () => {
    expect(PAYER_CONCENTRATION.schema).toBe("paystage-market-payer-concentration/v1");
    expect(PAYER_CONCENTRATION.window.seconds).toBeGreaterThan(0);
    expect(PAYER_CONCENTRATION.apps.length).toBeGreaterThan(0);
    for (const app of PAYER_CONCENTRATION.apps) {
      if (app.status === "not measured") {
        expect(app.payers6h).toBeNull();
        expect(app.topTenShare).toBeNull();
        continue;
      }
      expect(app.payers6h).not.toBeNull();
      const derived = concentrationOf(app.payers6h);
      expect(app.distinctPayers).toBe(derived.distinctPayers);
      expect(app.topPayerShare).toBe(derived.topPayerShare);
      expect(app.topTenShare).toBe(derived.topTenShare);
      if (app.transfers6h === 0) {
        // A measured zero: the scan ran and found no transfer, so there is no share to print.
        expect(app.topTenShare).toBeNull();
        expect(app.topPayerShare).toBeNull();
        continue;
      }
      expect(app.topTenShare as number).toBeLessThanOrEqual(1);
      expect(app.topPayerShare as number).toBeLessThanOrEqual(1);
      expect(app.topTenShare as number).toBeGreaterThanOrEqual(app.topPayerShare as number);
    }
    expect(PAYER_CONCENTRATION.sample.measuredChains.length).toBeGreaterThan(0);
  });

  it("never lists one chain as both measured and not measured", () => {
    // A chain can be measured for one app and refused for another; the refusal belongs on that app's
    // chain cell, not in the sample's not-measured list, or the page calls a measured chain unmeasured.
    const overlap = PAYER_CONCENTRATION.sample.notMeasuredChains.filter((chain) =>
      PAYER_CONCENTRATION.sample.measuredChains.includes(chain),
    );
    expect(overlap).toEqual([]);
  });
});

describe("one payout address is one payee", () => {
  const app = (host: string, address: string, transfers: number, income: number): PayerApp => ({
    rank: 1,
    host,
    name: null,
    aliasHosts: [host],
    income7dUsd: income,
    payoutAddress: address,
    status: "measured",
    reason: null,
    perChain: [],
    payers6h: { "0x0000000000000000000000000000000000000001": { transfers6h: transfers, valueAtomic: "1000000" } },
    distinctPayers: 1,
    topPayerShare: 1,
    topTenShare: 1,
    transfers6h: transfers,
    valueUsd: 1,
  });

  it("counts a shared address once and reports the before/after difference", () => {
    const rows = dedupeByPayoutAddress([
      app("ax1-new.vercel.app", "0x7284D41b5b852F2bd4c99bDf95043D84452d299C", 900, 1_000),
      app("console.ax1.vc", "0x7284d41b5b852f2bd4c99bdf95043d84452d299c", 900, 1_000),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].hosts).toHaveLength(2);
    expect(rows[0].before.rows).toBe(2);
    expect(rows[0].before.transfers).toBe(1_800);
    expect(rows[0].transfers6h).toBe(900);
    expect(rows[0].duplicate.transfers).toBe(900);
    expect(rows[0].duplicate.transfers).toBeGreaterThan(0);
    expect(rows[0].before.incomeUsd).toBe(2_000);
    expect(rows[0].incomeUsd).toBe(1_000);
    expect(rows[0].duplicate.incomeUsd).toBe(1_000);
  });

  it("leaves apps with distinct addresses as distinct rows", () => {
    const rows = dedupeByPayoutAddress([
      app("one.example", "0x0000000000000000000000000000000000000001", 10, 10),
      app("two.example", "0x0000000000000000000000000000000000000002", 20, 20),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.duplicate.transfers === 0)).toBe(true);
  });

  it("groups the committed per-seller table by payout address and only reduces the total", () => {
    const sellers = LATEST?.sellers ?? [];
    const deduped = dedupeSellerRows(sellers);
    expect(deduped.length).toBeLessThanOrEqual(sellers.length);
    const before = sellers.reduce((sum, seller) => sum + seller.income7dUsd, 0);
    const after = deduped.reduce((sum, seller) => sum + seller.income7dUsd, 0);
    expect(after).toBeLessThanOrEqual(before);
    expect(deduped.reduce((sum, seller) => sum + seller.duplicateIncomeUsd, 0)).toBeCloseTo(before - after, 9);
    expect(deduped.some((seller) => seller.duplicateIncomeUsd > 0)).toBe(true);
  });
});

describe("the published surface", () => {
  it("renders the concentration table, its window, and the dedupe correction", () => {
    const html = renderToStaticMarkup(createElement(ChainSplitPage));
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const ax1 = PAYER_CONCENTRATION.apps.find((app) => app.host === "ax1-new.vercel.app");
    expect(text).toContain("Payer concentration per app");
    expect(text).toContain("Top-ten share");
    expect(text).toContain("One payout address, one row");
    if (ax1?.status === "measured") expect(text).toContain(formatShare(ax1.topTenShare as number));
    expect(text).toContain("not measured");
  });
});

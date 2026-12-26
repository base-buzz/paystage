import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { PROVIDER_PAYOUTS } from "@/lib/market-provider-payouts";

/**
 * #1798 / R728 — the provider-report payout-set section on /market/payees.
 *
 * bitrefill and moonbeam share a payout address set and the same Base-USDC day series, yet the upstream
 * flag said only moonbeam was shared. The page prints the derived flag on both, counts the shared payee
 * set once in the income total, and surfaces incomeOnBase.days (transfers + usdc per day) beside income.
 */
describe("#1798 shared payout sets and incomeOnBase.days on the market page", () => {
  const html = renderToStaticMarkup(createElement(PayeeMarketPage)).replace(/&#x27;/g, "'");
  const byHost = new Map(PROVIDER_PAYOUTS.hosts.map((row) => [row.host, row]));

  it("sets payoutAddressShared true for both bitrefill and moonbeam from their overlapping set", () => {
    expect(byHost.get("api.bitrefill.com")?.payoutAddressShared).toBe(true);
    expect(byHost.get("next.moonbeam.network")?.payoutAddressShared).toBe(true);
    expect(byHost.get("api.bitrefill.com")?.upstreamPayoutAddressShared).toBe(false);
    expect(byHost.get("api.bitrefill.com")?.flagMismatch).toBe(true);
    expect(html).toContain('data-shared-payout-host="api.bitrefill.com"');
    expect(html).toContain('data-shared-payout-host="next.moonbeam.network"');
    expect(html).toContain("payoutAddressShared: true");
  });

  it("counts the shared payee set once, not the host sum", () => {
    expect(PROVIDER_PAYOUTS.incomeTotals.rawHostIncomeUsd).toBe(292861.59);
    expect(PROVIDER_PAYOUTS.incomeTotals.dedupedIncomeUsd).toBe(146430.98);
    expect(PROVIDER_PAYOUTS.incomeTotals.duplicateIncomeUsd).toBe(146430.61);
    expect(PROVIDER_PAYOUTS.sharedGroups).toHaveLength(1);
    const group = PROVIDER_PAYOUTS.sharedGroups[0];
    expect(group.hosts).toEqual(["api.bitrefill.com", "next.moonbeam.network"]);
    expect(group.incomeOnceUsd).toBeLessThan(group.incomeHostSumUsd);
    expect(html).toContain("$292,861.59");
    expect(html).toContain("$146,430.98");
    expect(html).toContain("$146,430.61");
  });

  it("surfaces incomeOnBase.days (transfers + usdc per day) beside the income", () => {
    const group = PROVIDER_PAYOUTS.sharedGroups[0];
    expect(group.incomeOnBase.days).toHaveLength(8);
    expect(group.incomeOnBase.days[0]).toEqual({ day: "2026-12-13", transfers: 270, usdc: 19013.99 });
    expect(html).toContain("incomeOnBase.days");
    expect(html).toContain('data-income-on-base-day="2026-12-13"');
    expect(html).toContain('data-income-on-base-transfers="270"');
    expect(html).toContain("$19,013.99");
    expect(html).toContain('data-income-on-base-day="2026-12-20"');
    expect(html).toContain("$19,283.61");
  });
});

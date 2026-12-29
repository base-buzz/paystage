import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import BoardSiteMethodPage from "@/app/board-site/method/page";
import {
  PAYOUT_ADDRESS_COVERAGE,
  PAYOUT_ADDRESS_DATE,
  PAYOUT_ADDRESS_SHARED,
  TOP_SHARED_ADDRESSES,
  flagLabel,
  formatPayoutUsd,
} from "@/lib/payout-address-clusters";

/**
 * #1368 — the payout-address attribution rule (R22, 2026-12-16).
 *
 * The observatory's per-host `payoutAddressShared` is not the grouping key: 230 of the 340
 * shared addresses are flagged false on every host. A shared address is one payee counted
 * once, never summed per host. These counts are derived from the address-grouped member list.
 */
vi.mock("@/lib/board", () => ({
  readBoard: async () => ({ ok: false, reason: "test-unreadable", query: "" }),
  unavailableReason: () => "test-unreadable",
}));

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

describe("#1368 the payout-address totals are derived once per address, not per host", () => {
  it("publishes the dated coverage: 3,937 of 5,801 host rows and 2,246 addresses", () => {
    expect(PAYOUT_ADDRESS_DATE).toBe("2026-12-16");
    expect(PAYOUT_ADDRESS_COVERAGE).toEqual({
      providers: 5801,
      addressableHosts: 3937,
      distinctAddresses: 2246,
      outsideMap: 1864,
      noSweepRow: 1047,
      noUsablePayTo: 817,
    });
  });

  it("counts the 340 shared addresses over 2,031 hosts once, and breaks down the per-host flag", () => {
    expect(PAYOUT_ADDRESS_SHARED.addresses).toBe(340);
    expect(PAYOUT_ADDRESS_SHARED.hosts).toBe(2031);
    expect(PAYOUT_ADDRESS_SHARED.incomeOnceUsd).toBe(149357);
    expect(PAYOUT_ADDRESS_SHARED.flagFalseClusters).toBe(230);
    expect(PAYOUT_ADDRESS_SHARED.flagTrueClusters).toBe(107);
    expect(PAYOUT_ADDRESS_SHARED.mixedFlagClusters).toBe(3);
    expect(PAYOUT_ADDRESS_SHARED.flagFalseHosts).toBe(497);
    expect(PAYOUT_ADDRESS_SHARED.duplicateUsd).toBe(161965.78);
    expect(PAYOUT_ADDRESS_SHARED.duplicatePct).toBe(43.72);
    expect(
      PAYOUT_ADDRESS_SHARED.flagFalseClusters +
        PAYOUT_ADDRESS_SHARED.flagTrueClusters +
        PAYOUT_ADDRESS_SHARED.mixedFlagClusters,
    ).toBe(340);
  });

  it("derives the flag breakdown from each address's hosts, never from the shared boolean", () => {
    expect(PAYOUT_ADDRESS_SHARED.flagFalseHosts).toBe(497);
    expect(PAYOUT_ADDRESS_SHARED.flagFalseHosts).toBeLessThan(PAYOUT_ADDRESS_SHARED.hosts);
    expect(flagLabel({ ...TOP_SHARED_ADDRESSES[0], flaggedShared: 0, flaggedNotShared: 2 })).toBe(
      "false on all 2 hosts",
    );
    expect(flagLabel({ ...TOP_SHARED_ADDRESSES[0], flaggedShared: 2, flaggedNotShared: 0 })).toBe(
      "true on all 2 hosts",
    );
    expect(flagLabel(TOP_SHARED_ADDRESSES[0])).toBe("mixed (1 true · 1 false)");
  });

  it("prints the top 15 shared addresses once each, never multiplied by host count", () => {
    expect(TOP_SHARED_ADDRESSES).toHaveLength(15);
    expect(new Set(TOP_SHARED_ADDRESSES.map((cluster) => cluster.payTo)).size).toBe(15);
    for (let index = 1; index < TOP_SHARED_ADDRESSES.length; index += 1) {
      expect(TOP_SHARED_ADDRESSES[index - 1].income7dUsd).toBeGreaterThanOrEqual(
        TOP_SHARED_ADDRESSES[index].income7dUsd,
      );
    }
    const top = TOP_SHARED_ADDRESSES[0];
    expect(top.payTo).toBe("0x480cd46e6fade651a0437deadda53d5c8e7d846a");
    expect(top.hostCount).toBe(2);
    expect(formatPayoutUsd(top.income7dUsd)).toBe("$129,311.51");
    expect(top.sumIncome7dUsd).toBeGreaterThan(top.income7dUsd);
    expect(formatPayoutUsd(top.income7dUsd * top.hostCount)).not.toBe(formatPayoutUsd(top.income7dUsd));
  });
});

describe("#1368 /method states the rule, the coverage and the dated member list", () => {
  it("renders the plain-language rule, the counts, and the member-list link", async () => {
    const element = await BoardSiteMethodPage();
    const html = renderToStaticMarkup(element);
    const text = textOf(html);

    expect(html).toContain('data-payout-address-attribution');
    expect(text).toContain("The unit is the payout address");
    expect(text).toContain("One address is one payee, not necessarily one seller.");
    expect(text).toContain("A shared address’s 7-day USDC inflow is counted once, and never summed per host.");
    expect(text).toContain("not the grouping key and not the address set");
    expect(text).toContain("3,937 of the 5,801");
    expect(text).toContain("2,246");
    expect(text).toContain("1,864 of 5,801");
    expect(text).toContain("230 of the 340");

    expect(html).toContain('href="https://402board.com/payout-address-clusters-2026-12-16.json"');
    expect(text).toContain("One payee, N hosts");
    expect(text).toContain("129,311.51");
    expect(text).not.toContain("258,622.32");
  });
});

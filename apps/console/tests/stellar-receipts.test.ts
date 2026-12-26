import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StellarReceiptsPanel } from "@/components/board-site/StellarReceiptsPanel";
import { MarketTabContent } from "@/components/board-site/MarketSections";
import {
  STELLAR_RECEIPTS,
  stellarReceiptsCopyProblems,
  stellarReceiptsProblems,
} from "@/lib/stellar-receipts";
import { deriveMarket, type MarketView } from "@/lib/board-model";
import { marketSellers } from "@/lib/listings";

const MARKET = {
  now: Date.parse("2026-12-18T05:32:06Z"),
  summary: {
    indexSettlements7d: 4094,
    indexAttributed7d: 27,
  },
  source: {
    capturedOn: "2026-12-01",
    windowDays: 7,
  },
} as unknown as MarketView;

const text = (html: string) =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x2F;/g, "/");

const html = text(renderToStaticMarkup(createElement(StellarReceiptsPanel, { market: MARKET })));
const marketTabHtml = text(
  renderToStaticMarkup(
    createElement(MarketTabContent, {
      market: deriveMarket(marketSellers(), [], Date.parse("2026-12-24T12:00:00Z")),
      testnetSettled: null,
      order: "settlements",
    }),
  ),
);

describe("#1610 Stellar USDC receipts artifact", () => {
  it("pins the dated totals: 1,278 transfers / 19.17 USDC / 30 senders across 11 payees to 2026-12-18", () => {
    expect(STELLAR_RECEIPTS.totals.transfers).toBe(1278);
    expect(STELLAR_RECEIPTS.totals.usdc).toBe("19.1731566");
    expect(STELLAR_RECEIPTS.totals.usdcDisplay).toBe("19.17");
    expect(STELLAR_RECEIPTS.totals.distinctSenders).toBe(30);
    expect(STELLAR_RECEIPTS.totals.payees).toBe(11);
    expect(STELLAR_RECEIPTS.measuredOn).toBe("2026-12-18");
    expect(STELLAR_RECEIPTS.totals.from).toBe("2026-03-31");
    expect(STELLAR_RECEIPTS.totals.to).toBe("2026-12-18");
    expect(STELLAR_RECEIPTS.copy.headline).toBe(
      "Stellar is used but early: 1,278 transfers / 19.17 USDC across 11 payees to 2026-12-18",
    );
    expect(STELLAR_RECEIPTS.copy.label).toBe("USDC receipts on Stellar, not a paid-call count");
    expect(STELLAR_RECEIPTS.copy.shortLabel).toBe("receipts, not paid calls");
    expect(stellarReceiptsProblems()).toEqual([]);
  });

  it("counts Soroban invoke_host_function SAC transfers and records the classic-only gap", () => {
    expect(STELLAR_RECEIPTS.methods.invokeHostFunction).toBe(1195);
    expect(STELLAR_RECEIPTS.methods.classicPayment).toBe(80);
    expect(STELLAR_RECEIPTS.methods.classicPathPayment).toBe(3);
    expect(STELLAR_RECEIPTS.methods.invokeHostFunction + STELLAR_RECEIPTS.methods.classicPayment + STELLAR_RECEIPTS.methods.classicPathPayment).toBe(
      STELLAR_RECEIPTS.totals.transfers,
    );
    const agent402 = STELLAR_RECEIPTS.payees.find((row) => row.hosts.includes("agent402.tools"));
    expect(agent402?.classicPaymentTransfers).toBe(0);
    expect(agent402?.invokeHostFunctionTransfers).toBe(741);
    expect(STELLAR_RECEIPTS.classicOnly.payeesZero).toBe(6);
    expect(STELLAR_RECEIPTS.classicOnly.payeesWithUsdc).toBe(5);
    expect(STELLAR_RECEIPTS.classicOnly.payeesZero + STELLAR_RECEIPTS.classicOnly.payeesWithUsdc).toBe(11);
    expect(STELLAR_RECEIPTS.copy.classicOnlySentence).toContain("asset_balance_changes");
    expect(STELLAR_RECEIPTS.copy.classicOnlySentence).toContain("invoke_host_function");
  });

  it("names the two dominant senders and their share of transfers", () => {
    expect(STELLAR_RECEIPTS.dominantSenders).toHaveLength(2);
    expect(STELLAR_RECEIPTS.dominantSenders[0].address).toBe(
      "GCEOU7BSH7RIVZXYQJUYBS76YCTNVB63XWZGT5ZNPWMJW6MUQKN2KX7C",
    );
    expect(STELLAR_RECEIPTS.dominantSenders[0].transfers).toBe(494);
    expect(STELLAR_RECEIPTS.dominantSenders[0].usdcDisplay).toBe("4.9980");
    expect(STELLAR_RECEIPTS.dominantSenders[0].payees).toBe(8);
    expect(STELLAR_RECEIPTS.dominantSenders[0].label).toBe("vet402 observatory (monitor)");
    expect(STELLAR_RECEIPTS.dominantSenders[1].address).toBe(
      "GBA2DDJ4KQXQCGNB7RUU5I2BK5SXROJFUNZV7EZ4XUS7RXFOXEPNY6O4",
    );
    expect(STELLAR_RECEIPTS.dominantSenders[1].transfers).toBe(353);
    expect(STELLAR_RECEIPTS.dominantSenders[1].usdcDisplay).toBe("0.5200");
    expect(STELLAR_RECEIPTS.dominantSenders[1].payees).toBe(1);
    expect(STELLAR_RECEIPTS.dominantSenders[1].label).toBe("Agent402 test payer (self-test)");
    expect(STELLAR_RECEIPTS.topTwoSharePct).toBe(66.3);
  });
});

describe("#1610 the 402board Market panel", () => {
  it("renders the dated Stellar receipts column beside the Base-USDC demand column", () => {
    expect(html).toContain("data-stellar-receipts");
    expect(html).toContain('data-stellar-asof="2026-12-18"');
    expect(html).toContain('data-stellar-transfers="1278"');
    expect(html).toContain('data-stellar-usdc="19.17"');
    expect(html).toContain('data-stellar-senders="30"');
    expect(html).toContain("data-base-demand-column");
    expect(html).toContain("data-stellar-receipts-column");
    expect(html).toContain("Base mainnet · USDC demand");
    expect(html).toContain("Stellar pubnet · USDC receipts");
    expect(html).toContain("Stellar is used but early: 1,278 transfers / 19.17 USDC across 11 payees to 2026-12-18");
    expect(html).toContain("USDC receipts on Stellar, not a paid-call count");
    expect(html).toContain("receipts, not paid calls");
    expect(html).toContain("data-stellar-dominant-senders");
    expect(html).toContain(STELLAR_RECEIPTS.dominantSenders[0].address);
    expect(html).toContain(STELLAR_RECEIPTS.dominantSenders[1].address);
    expect(html).toContain("vet402 observatory (monitor)");
    expect(html).toContain("Agent402 test payer (self-test)");
    expect(html).toContain("494 transfers / 4.9980 USDC to 8 payees");
    expect(html).toContain("353 transfers / 0.5200 USDC to 1 payee");
    expect(html).toContain("not demand without the monitor class");
    expect(html).toContain("data-stellar-demand-caveat");
    expect(html).toContain("data-source=\"probe\"");
    expect(html).toContain("asset_balance_changes");
    expect(html).toContain("invoke_host_function");
    expect(html).toContain("data-stellar-classic-only");
  });

  it("is rendered on the 402board Market tab itself, beside the Base demand method note", () => {
    expect(marketTabHtml).toContain("data-stellar-receipts");
    expect(marketTabHtml).toContain(
      "Stellar is used but early: 1,278 transfers / 19.17 USDC across 11 payees to 2026-12-18",
    );
    expect(marketTabHtml).toContain("receipts, not paid calls");
    expect(marketTabHtml).toContain("data-base-demand-column");
    expect(marketTabHtml).toContain("Base mainnet · USDC demand");
    expect(marketTabHtml).toContain("Stellar pubnet · USDC receipts");
    expect(marketTabHtml).toContain("vet402 observatory (monitor)");
    expect(marketTabHtml).toContain("Agent402 test payer (self-test)");
    expect(marketTabHtml).not.toMatch(/checked\s+box/i);
  });

  it("never claims Stellar is a checked box, paid calls, or equal to Base demand", () => {
    expect(html).not.toMatch(/checked\s+box/i);
    expect(html).not.toMatch(/\b1,278\s+paid\s+calls?\b/i);
    expect(html).not.toMatch(/equals\s+base\s+demand/i);
    expect(html).toContain("not a paid-call count");
    expect(html).toContain("not summed into it");
  });

  it("the copy guard refuses the three forbidden readings and accepts the rendered panel", () => {
    expect(stellarReceiptsCopyProblems("Stellar is a checked box.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("1,278 paid calls on Stellar.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("Stellar demand equals Base demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems(html, "panel")).toEqual([]);
  });
});

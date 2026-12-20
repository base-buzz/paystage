import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StellarReceiptsPanel } from "@/components/board-site/StellarReceiptsPanel";
import {
  STELLAR_RECEIPTS,
  stellarReceiptsCopyProblems,
  stellarReceiptsProblems,
} from "@/lib/stellar-receipts";
import type { MarketView } from "@/lib/board-model";

const MARKET = {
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

  it("labels vet402 and Lumi as monitors, states the top-six figure, and keeps other senders as the residual", () => {
    const mc = STELLAR_RECEIPTS.monitorClass;
    expect(mc.wallets).toHaveLength(6);
    expect(mc.topSix.transfers).toBe(1197);
    expect(mc.topSix.usdcDisplay).toBe("6.6106");
    expect(mc.topSix.transferSharePct).toBe(93.7);
    expect(mc.topSix.usdcSharePct).toBe(34.5);
    expect(mc.topSix.ofTransfers).toBe(1278);
    expect(mc.topSix.ofUsdc).toBe("19.1732");
    const vet402 = mc.wallets.find((row) => row.shortAddress === "GCEOU7BS…");
    const lumi = mc.wallets.find((row) => row.shortAddress === "GCKTH26V…");
    expect(vet402?.kind).toBe("monitor");
    expect(vet402?.label).toBe("vet402 observatory (monitor)");
    expect(vet402?.transfers).toBe(494);
    expect(lumi?.kind).toBe("monitor");
    expect(lumi?.label).toBe("Lumi Trades (monitor)");
    expect(lumi?.transfers).toBe(184);
    expect(mc.otherSenders.label).toBe("other senders");
    expect(mc.otherSenders.wallets).toBe(24);
    expect(mc.otherSenders.transfers).toBe(81);
    expect(mc.otherSenders.usdcDisplay).toBe("12.5626");
    expect(mc.topSix.transfers + mc.otherSenders.transfers).toBe(STELLAR_RECEIPTS.totals.transfers);
    expect(STELLAR_RECEIPTS.copy.demandCaveat).toContain("not demand without the monitor class");
  });

  it("splits the residual into the five R612 classes and says it is not demand, with no refunds", () => {
    const rs = STELLAR_RECEIPTS.residualSplit;
    expect(rs.noRefunds).toBe(true);
    expect(rs.refundsNote).toContain("No refunds appear in the inbound data");
    expect(rs.refundsNote).toContain("outbound");
    expect(rs.total.transfers).toBe(81);
    expect(rs.total.usdcDisplay).toBe("12.5626");
    expect(rs.classes.map((row) => [row.key, row.label, row.transfers, row.usdc, row.usdcDisplay])).toEqual([
      ["invokeListedExternal", "invoke at a listed price", 26, "0.132", "0.132"],
      ["invokeNotListed", "invoke not at list", 40, "7.0649006", "7.065"],
      ["invokeListedSelf", "invoke self", 4, "0.013", "0.013"],
      ["classicExternal", "classic external", 7, "2.9167477", "2.917"],
      ["classicSelf", "classic self", 4, "2.4359083", "2.436"],
    ]);
    expect(rs.classes.reduce((sum, row) => sum + row.transfers, 0)).toBe(STELLAR_RECEIPTS.monitorClass.otherSenders.transfers);
    expect(STELLAR_RECEIPTS.copy.otherSendersSentence).toContain("residual is not demand");
    expect(STELLAR_RECEIPTS.copy.otherSendersSentence).toContain("no refunds");
    expect(STELLAR_RECEIPTS.copy.residualSplitSentence).toBe("Residual split by Horizon operation and the payee's listed Stellar price.");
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
    expect(STELLAR_RECEIPTS.dominantSenders[1].address).toBe(
      "GBA2DDJ4KQXQCGNB7RUU5I2BK5SXROJFUNZV7EZ4XUS7RXFOXEPNY6O4",
    );
    expect(STELLAR_RECEIPTS.dominantSenders[1].transfers).toBe(353);
    expect(STELLAR_RECEIPTS.dominantSenders[1].usdcDisplay).toBe("0.5200");
    expect(STELLAR_RECEIPTS.dominantSenders[1].payees).toBe(1);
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
    expect(html).toContain("GCEOU7BSH7RIVZXYQJUYBS76YCTNVB63XWZGT5ZNPWMJW6MUQKN2KX7C");
    expect(html).toContain("GBA2DDJ4KQXQCGNB7RUU5I2BK5SXROJFUNZV7EZ4XUS7RXFOXEPNY6O4");
    expect(html).toContain("494 transfers / 4.9980 USDC to 8 payees");
    expect(html).toContain("353 transfers / 0.5200 USDC to 1 payee");
    expect(html).toContain("asset_balance_changes");
    expect(html).toContain("invoke_host_function");
    expect(html).toContain("data-stellar-classic-only");
    expect(html).toContain("data-stellar-monitor-class");
    expect(html).toContain("data-stellar-demand-caveat");
    expect(html).toContain("data-stellar-other-senders");
    expect(html).toContain("vet402 observatory (monitor)");
    expect(html).toContain("Lumi Trades (monitor)");
    expect(html).toContain("1,197 of 1,278 transfers (93.7%)");
    expect(html).toContain("6.6106 of 19.1732 USDC (34.5%)");
    expect(html).toContain("not demand without the monitor class");
    expect(html).toContain("Other senders");
    expect(html).toContain("data-stellar-residual-split");
    expect(html).toContain('data-stellar-residual-transfers="81"');
    expect(html).toContain('data-stellar-residual-usdc="12.5626"');
    expect(html).toContain('data-residual-class="invokeListedExternal"');
    expect(html).toContain('data-residual-label="invoke at a listed price"');
    expect(html).toContain('data-residual-transfers="26"');
    expect(html).toContain('data-residual-usdc="0.132"');
    expect(html).toContain('data-residual-class="invokeNotListed"');
    expect(html).toContain('data-residual-label="invoke not at list"');
    expect(html).toContain('data-residual-transfers="40"');
    expect(html).toContain('data-residual-usdc="7.065"');
    expect(html).toContain('data-residual-class="invokeListedSelf"');
    expect(html).toContain('data-residual-label="invoke self"');
    expect(html).toContain('data-residual-transfers="4"');
    expect(html).toContain('data-residual-usdc="0.013"');
    expect(html).toContain('data-residual-class="classicExternal"');
    expect(html).toContain('data-residual-label="classic external"');
    expect(html).toContain('data-residual-transfers="7"');
    expect(html).toContain('data-residual-usdc="2.917"');
    expect(html).toContain('data-residual-class="classicSelf"');
    expect(html).toContain('data-residual-label="classic self"');
    expect(html).toContain('data-residual-transfers="4"');
    expect(html).toContain('data-residual-usdc="2.436"');
    expect(html).toContain("residual is not demand");
    expect(html).toContain("no refunds");
  });

  it("never claims Stellar is a checked box, paid calls, or equal to Base demand", () => {
    expect(html).not.toMatch(/checked\s+box/i);
    expect(html).not.toMatch(/\b1,278\s+paid\s+calls?\b/i);
    expect(html).not.toMatch(/equals\s+base\s+demand/i);
    expect(html).not.toMatch(/1,278\s+transfers?\s+(?:is|are|=)\s+(?:market\s+)?demand/i);
    expect(html).not.toMatch(/residual\s+(?:is|are)\s+(?:market\s+)?demand/i);
    expect(html).toContain("not a paid-call count");
    expect(html).toContain("not summed into it");
  });

  it("the copy guard refuses the forbidden and demand-quote readings and accepts the rendered panel", () => {
    expect(stellarReceiptsCopyProblems("Stellar is a checked box.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("1,278 paid calls on Stellar.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("Stellar demand equals Base demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("1,278 transfers are demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("Stellar demand is 1,278 transfers.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("The residual is demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("81 transfers are demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("including funding, refunds and classic payments").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems(html, "panel")).toEqual([]);
  });
});

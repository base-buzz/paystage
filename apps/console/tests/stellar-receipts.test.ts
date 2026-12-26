import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StellarReceiptsPanel } from "@/components/board-site/StellarReceiptsPanel";
import {
  STELLAR_RECEIPTS,
  classifyNotAtListTransfer,
  notAtListFixtureProblems,
  notAtListLabelProblems,
  stellarNotAtListSplitProblems,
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

  it("splits the 40 not-at-list invokes into 9 page-price and 31 funding/undetermined, keeping 26 / 0.132 USDC", () => {
    const nal = STELLAR_RECEIPTS.notAtListSplit;
    expect(nal.senders).toBe(8);
    expect(nal.senderNote).toBe("8 unlabelled single-seller wallets");
    expect(nal.total.transfers).toBe(40);
    expect(nal.total.usdc).toBe("7.0649006");
    expect(nal.total.usdcDisplay).toBe("7.065");
    expect(nal.pagePrice.key).toBe("invokePagePrice");
    expect(nal.pagePrice.label).toBe("invoke at the page price");
    expect(nal.pagePrice.transfers).toBe(9);
    expect(nal.pagePrice.usdc).toBe("4.01");
    expect(nal.pagePrice.usdcDisplay).toBe("4.010");
    expect(nal.pagePrice.sellers.map((row) => [row.host, row.transfers, row.usdcDisplay, row.pagePrice, row.acceptPrice, row.note])).toEqual([
      ["reel24-web-792007954609.us-central1.run.app", 8, "4.000", "0.50", "19.99", "page $0.50 vs accept $19.99"],
      ["helprentdanang.com", 1, "0.010", "0.01", "0.25", "page $0.01 vs accept $0.25"],
    ]);
    expect(nal.unmatched.key).toBe("invokeUnmatched");
    expect(nal.unmatched.label).toBe("funding/undetermined");
    expect(nal.unmatched.transfers).toBe(31);
    expect(nal.unmatched.usdc).toBe("3.0549006");
    expect(nal.unmatched.usdcDisplay).toBe("3.055");
    expect(nal.unmatched.senders).toBe(7);
    expect(nal.unmatched.senderNote).toBe("7 of the 8 unlabelled single-seller wallets");
    expect(STELLAR_RECEIPTS.residualSplit.classes[0]).toMatchObject({
      key: "invokeListedExternal",
      label: "invoke at a listed price",
      transfers: 26,
      usdc: "0.132",
      usdcDisplay: "0.132",
    });
    expect(STELLAR_RECEIPTS.copy.notAtListSplitSentence).toContain("page $X vs accept $Y");
    expect(nal.pagePrice.sellers[0].note).toBe("page $0.50 vs accept $19.99");
    expect(nal.pagePrice.sellers[1].note).toBe("page $0.01 vs accept $0.25");
    expect(STELLAR_RECEIPTS.copy.notAtListSplitSentence).toContain("funding/undetermined");
    expect(STELLAR_RECEIPTS.copy.notAtListSplitSentence).toContain("8 unlabelled single-seller wallets");
    expect(STELLAR_RECEIPTS.copy.notAtListSplitSentence).toContain("26 / 0.132 USDC");
    expect(stellarNotAtListSplitProblems(nal)).toEqual([]);
  });

  it("labels a page-price-matching and an accept-matching transfer, and fails an unlabelled page/accept disagreement", () => {
    const FIXTURE = [
      { host: "page.example", amountUsd: "0.50", pagePrice: "0.50", acceptPrices: ["19.99"] },
      { host: "accept.example", amountUsd: "0.25", pagePrice: "0.01", acceptPrices: ["0.25"] },
      { host: "agree.example", amountUsd: "0.01", pagePrice: "0.01", acceptPrices: ["0.01"] },
      { host: "topup.example", amountUsd: "0.003", pagePrice: "0.001", acceptPrices: ["0.001"] },
    ];
    const [page, accept, agree, topup] = FIXTURE.map(classifyNotAtListTransfer);
    expect([page.match, page.label, page.note]).toEqual(["page-price", "at the page price", "page $0.50 vs accept $19.99"]);
    expect([accept.match, accept.label, accept.note]).toEqual(["accept-price", "at the 402 accept price", "page $0.01 vs accept $0.25"]);
    expect([agree.match, agree.pageAcceptDisagree, agree.note]).toEqual(["page-price", false, null]);
    expect([topup.match, topup.label]).toEqual(["funding/undetermined", "funding/undetermined"]);
    expect(notAtListFixtureProblems(FIXTURE)).toEqual([]);
    // An accept match on a host whose page and accept agree carries no disagreement note.
    expect(classifyNotAtListTransfer({ host: "agree.example", amountUsd: "0.01", pagePrice: "0.01", acceptPrices: ["0.01"] }).note).toBeNull();
    // A missing page price is not a disagreement and never a guessed zero.
    const noPage = classifyNotAtListTransfer({ host: "nopage.example", amountUsd: "0.25", pagePrice: null, acceptPrices: ["0.25"] });
    expect([noPage.match, noPage.pageAcceptDisagree, noPage.note]).toEqual(["accept-price", false, null]);
  });

  it("fails the fixture when a page/accept disagreement is carried without its note", () => {
    const pageRow = classifyNotAtListTransfer({ host: "page.example", amountUsd: "0.50", pagePrice: "0.50", acceptPrices: ["19.99"] });
    expect(notAtListLabelProblems([pageRow])).toEqual([]);
    // The classifier always writes the note; the guard is what refuses a row that lost it.
    expect(notAtListLabelProblems([{ ...pageRow, note: null }]).some((problem) => /carried without its note/i.test(problem))).toBe(true);
    expect(notAtListLabelProblems([{ ...pageRow, note: "accept $19.99" }]).some((problem) => /is not of the form/i.test(problem))).toBe(true);
    expect(notAtListLabelProblems([{ ...pageRow, note: "page $0.50 vs accept $0.25" }]).some((problem) => /names accept \$0\.25, which we do not hold/i.test(problem))).toBe(
      true,
    );
  });

  it("fails when a page/accept disagreement is carried without its note", () => {
    const mutated = JSON.parse(JSON.stringify(STELLAR_RECEIPTS));
    delete mutated.notAtListSplit.pagePrice.sellers[0].note;
    expect(stellarNotAtListSplitProblems(mutated.notAtListSplit).some((problem) => /page\/accept disagreement .* without its note/i.test(problem))).toBe(true);
    expect(stellarReceiptsProblems(mutated).some((problem) => /page\/accept disagreement .* without its note/i.test(problem))).toBe(true);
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
    expect(html).toContain("data-stellar-not-at-list-split");
    expect(html).toContain("data-stellar-not-at-list-sentence");
    expect(html).toContain('data-notatlist-class="invokePagePrice"');
    expect(html).toContain('data-notatlist-label="invoke at the page price"');
    expect(html).toContain('data-notatlist-transfers="9"');
    expect(html).toContain('data-notatlist-usdc="4.010"');
    expect(html).toContain('data-page-price-host="reel24-web-792007954609.us-central1.run.app"');
    expect(html).toContain('data-page-price-note="page $0.50 vs accept $19.99"');
    expect(html).toContain('data-page-price-host="helprentdanang.com"');
    expect(html).toContain('data-page-price-note="page $0.01 vs accept $0.25"');
    expect(html).toContain('data-notatlist-class="invokeUnmatched"');
    expect(html).toContain('data-notatlist-label="funding/undetermined"');
    expect(html).toContain('data-notatlist-transfers="31"');
    expect(html).toContain('data-notatlist-usdc="3.055"');
    expect(html).toContain("funding/undetermined");
    expect(html).toContain("8 unlabelled single-seller wallets");
    expect(html).toContain("26 / 0.132 USDC");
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
    expect(stellarReceiptsCopyProblems("31 transfers are demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("3.055 USDC is demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("funding/undetermined is demand.").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems("including funding, refunds and classic payments").length).toBeGreaterThan(0);
    expect(stellarReceiptsCopyProblems(html, "panel")).toEqual([]);
  });
});

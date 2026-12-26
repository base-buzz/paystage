import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Ax1PayeeNote } from "@/components/board-site/Ax1PayeeNote";
import { PayeeProfileView } from "@/components/board-site/PayeePageView";
import { readPayeeProfile } from "@/lib/payee-page";
import {
  AX1_PAYEE,
  AX1_PRICES,
  effectivePriceForLevel,
  formatAx1Usd,
  isAx1Payee,
  k0InDiscountedGroupCaveat,
  k0InDiscountedGroups,
  levelForBalance,
  SUPPLY_RUN_FEE_USD,
  SUPPLY_RUN_PACK_PRICE_USD,
  SUPPLY_RUN_RUN_PRICE_USD,
  supplyRunPriceSentence,
  walletPriceBasis,
} from "@/lib/ax1-prices";

const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/");

/**
 * Fixture for #1724: a K3 wallet and a K0 wallet (plus the K1/K2 boundaries). Each case
 * labels the Verdict price the wallet pays and its basis — inferred from the $AX1 Key
 * ladder, not documented.
 */
const fixture = [
  {
    name: "k0-wallet-pays-list-price",
    wallet: "0x1111111111111111111111111111111111111111",
    ax1Balance: 0,
    expected: { level: "K0", priceUsd: 0.02, discountPct: 0, basisIncludes: ["K0", "$0.02", "inferred", "not documented"] },
  },
  {
    name: "k1-wallet-pays-2.5-percent-off",
    wallet: "0x1111111111111111111111111111111111111112",
    ax1Balance: 750,
    expected: { level: "K1", priceUsd: 0.0195, discountPct: 2.5, basisIncludes: ["K1", "750", "$0.0195", "inferred", "not documented"] },
  },
  {
    name: "k2-wallet-pays-5-percent-off",
    wallet: "0x1111111111111111111111111111111111111113",
    ax1Balance: 7500,
    expected: { level: "K2", priceUsd: 0.019, discountPct: 5, basisIncludes: ["K2", "7,500", "$0.019", "inferred", "not documented"] },
  },
  {
    name: "k3-wallet-pays-7.5-percent-off",
    wallet: "0x1111111111111111111111111111111111111114",
    ax1Balance: 65000,
    expected: { level: "K3", priceUsd: 0.0185, discountPct: 7.5, basisIncludes: ["K3", "60,000", "$0.0185", "inferred", "not documented"] },
  },
] as const;

describe("#1724 AX1 Verdict price ladder", () => {
  it("labels the $0.02 list price beside effective $0.02/$0.0195/$0.019/$0.0185 with 2.5% steps", () => {
    expect(AX1_PRICES.listPriceUsd).toBe(0.02);
    expect(AX1_PRICES.priceStepPct).toBe(2.5);
    expect(AX1_PRICES.priceLadder.map((row) => [row.level, row.effectivePriceUsd, row.discountPct])).toEqual([
      ["K0", 0.02, 0],
      ["K1", 0.0195, 2.5],
      ["K2", 0.019, 5],
      ["K3", 0.0185, 7.5],
    ]);
    expect(AX1_PRICES.priceLadder.map((row) => row.threshold)).toEqual([0, 750, 7500, 60000]);
    expect(AX1_PRICES.priceLadder.map((row) => row.weeklyScoredRunCap)).toEqual([300, 1500, 6000, null]);
    expect(AX1_PRICES.priceLadder.every((row) => row.inferred === true)).toBe(true);
    for (const level of ["K0", "K1", "K2", "K3"] as const) {
      expect(effectivePriceForLevel(level)).toBe(AX1_PRICES.priceLadder.find((row) => row.level === level)!.effectivePriceUsd);
    }
    expect(formatAx1Usd(0.0185)).toBe("$0.0185");
  });

  it("says the ladder is inferred from the $AX1 Key ladder and not documented; 712/712 $0.02 payers were K0", () => {
    expect(AX1_PRICES.documented.verdict).toMatch(/\$0\.02/);
    expect(AX1_PRICES.documented.discountDocumented).toBe(false);
    expect(AX1_PRICES.documented.keysDocumentedAs).toMatch(/weekly caps 300\/1500\/6000\/none/);
    expect(AX1_PRICES.labels.basis).toMatch(/inferred from the \$AX1 Key ladder/);
    expect(AX1_PRICES.labels.basis).toMatch(/not documented/);
    expect(AX1_PRICES.labels.statement).toMatch(/not documented/);
    expect(AX1_PRICES.labels.statement).toMatch(/0 \/ 2\.5 \/ 5 \/ 7\.5%/);
    const k0 = AX1_PRICES.priceLadder.find((row) => row.level === "K0")!;
    expect(k0.wallets).toBe(712);
    expect(k0.observedAtWindowStart.K0).toBe(712);
    const k1 = AX1_PRICES.priceLadder.find((row) => row.level === "K1")!;
    expect(k1.observedAtWindowStart.K1).toBe(101);
    expect(k1.wallets).toBe(138);
    const k2 = AX1_PRICES.priceLadder.find((row) => row.level === "K2")!;
    expect(k2.observedAtWindowStart.K2).toBe(26);
    expect(k2.wallets).toBe(86);
    const k3 = AX1_PRICES.priceLadder.find((row) => row.level === "K3")!;
    expect(k3.observedAtWindowStart.K3).toBe(11);
    expect(k3.observedAtWindowStart.K2).toBe(9);
    expect(k3.wallets).toBe(41);
  });

  it("answers Supply Run outside the 449: none — 29 Clash-only payers are $0.001 dust, 1 single-pack wallet", () => {
    const supply = AX1_PRICES.supplyRunOutside;
    expect(supply.answer).toBe("none");
    expect(supply.clashOnlyPayers).toBe(29);
    expect(supply.clashOnlyTransfers).toBe(10959);
    expect(supply.dustTransfers).toBe(10771);
    expect(supply.packPayersOutsideAx1).toBe(1);
    expect(supply.packWalletsOutsideAx1).toEqual(["0x37747fc7a4a53b70b554ef0388f6220f212ee92c"]);
    expect(supply.clash02PackPayers).toBe(447);
    expect(supply.ax1FeePayers).toBe(445);
    expect(supply.bothPackAndFee).toBe(445);
    expect(supply.hourlyCadenceOutside449).toBe(false);
    expect(supply.statement).toMatch(/Supply Run outside the 449/);
    expect(supply.statement).toMatch(/\$0\.001/);
    expect(supply.statement).toMatch(/1 single-pack wallet/);
    expect(supply.statement).toContain("0x37747fc7a4a53b70b554ef0388f6220f212ee92c");
  });

  it("fixture: a K3 wallet pays $0.0185 and a K0 wallet pays $0.02, each labelled with its basis", () => {
    for (const testCase of fixture) {
      const labelled = walletPriceBasis({ address: testCase.wallet, ax1Balance: testCase.ax1Balance });
      expect(labelled, testCase.name).not.toBeNull();
      expect(labelled!.keyLevel, testCase.name).toBe(testCase.expected.level);
      expect(labelled!.priceUsd, testCase.name).toBe(testCase.expected.priceUsd);
      expect(labelled!.discountPct, testCase.name).toBe(testCase.expected.discountPct);
      expect(labelled!.discountDocumented, testCase.name).toBe(false);
      expect(labelled!.ladderDocumented, testCase.name).toBe(false);
      for (const token of testCase.expected.basisIncludes) {
        expect(labelled!.basis.toLowerCase(), `${testCase.name}: ${labelled!.basis}`).toContain(token.toLowerCase());
      }
    }
    const k3 = fixture.find((entry) => entry.expected.level === "K3")!;
    const k0 = fixture.find((entry) => entry.expected.level === "K0")!;
    expect(walletPriceBasis({ address: k3.wallet, ax1Balance: k3.ax1Balance })!.priceUsd).toBe(0.0185);
    expect(walletPriceBasis({ address: k0.wallet, ax1Balance: k0.ax1Balance })!.priceUsd).toBe(0.02);
    expect(levelForBalance(60000)).toBe("K3");
    expect(levelForBalance(0)).toBe("K0");
    expect(levelForBalance(-1)).toBeNull();
    expect(walletPriceBasis({ address: k0.wallet, ax1Balance: -1 })).toBeNull();
  });

  it("renders the note on the AX1 payee profile page, not only the unmapped fallback", () => {
    const profile = readPayeeProfile(AX1_PAYEE);
    expect(profile, "the AX1 payee must have a profile, or the note would render on the fallback only").not.toBeNull();
    const html = decode(
      renderToStaticMarkup(createElement(PayeeProfileView, { profile: profile!, ax1Note: createElement(Ax1PayeeNote) })),
    );
    expect(html).toContain(`data-payee="${AX1_PAYEE}"`);
    expect(html).toContain(`data-ax1-payee-note="${AX1_PAYEE}"`);
    expect(html).toContain("inferred, not documented");
    expect(html).toContain("$0.0185");
  });

  it("renders the AX1 payee note with the four prices, the basis and the Supply Run answer", () => {
    const html = decode(renderToStaticMarkup(createElement(Ax1PayeeNote)));
    expect(isAx1Payee(AX1_PAYEE)).toBe(true);
    expect(isAx1Payee("0x7284D41b5b852F2bd4c99bDf95043D84452d299C")).toBe(true);
    expect(isAx1Payee("0x0000000000000000000000000000000000000001")).toBe(false);
    expect(html).toContain(`data-ax1-payee-note="${AX1_PAYEE}"`);
    expect(html).toContain("AX1 Verdict price ladder");
    expect(html).toContain("inferred");
    expect(html).toContain("not documented");
    expect(html).toContain("AX1 Key ladder");
    for (const price of ["$0.02", "$0.0195", "$0.019", "$0.0185"]) expect(html).toContain(price);
    for (const level of ["K0", "K1", "K2", "K3"]) expect(html).toContain(`data-ax1-level="${level}"`);
    expect(html).toContain('data-ax1-effective-price="0.0185"');
    expect(html).toContain('data-ax1-effective-price="0.02"');
    expect(html).toContain("60,000");
    expect(html).toContain("7,500");
    expect(html).toContain("712 of 712");
    expect(html).toContain("Supply Run outside the 449");
    expect(html).toContain("$0.001");
    expect(html).toContain("1 single-pack wallet");
    expect(html).toContain("no hourly pack+fee cadence outside the 449");
  });

  it("caveat: K0 wallets sit inside the discounted groups (36/138, 55/86, 20/41 at window start)", () => {
    expect(k0InDiscountedGroups()).toEqual([
      { level: "K1", threshold: 750, k0AtWindowStart: 36, wallets: 138 },
      { level: "K2", threshold: 7500, k0AtWindowStart: 55, wallets: 86 },
      { level: "K3", threshold: 60000, k0AtWindowStart: 20, wallets: 41 },
    ]);
    const caveat = k0InDiscountedGroupCaveat();
    expect(caveat).toContain("36 of 138 K1 payers");
    expect(caveat).toContain("55 of 86 K2 payers");
    expect(caveat).toContain("20 of 41 K3 payers");
    expect(caveat).toContain("held 0 $AX1");
    expect(caveat).toMatch(/not a per-wallet balance rule/);
    const html = decode(renderToStaticMarkup(createElement(Ax1PayeeNote)));
    expect(html).toContain("data-ax1-k0-caveat");
    expect(html).toContain("36 of 138 K1 payers");
  });

  it("prices Supply Run at its own list prices ($0.02 pack + $0.01 fee = $0.03 a run), not the discounted Verdict price", () => {
    expect(SUPPLY_RUN_PACK_PRICE_USD).toBe(0.02);
    expect(SUPPLY_RUN_FEE_USD).toBe(0.01);
    expect(SUPPLY_RUN_RUN_PRICE_USD).toBe(0.03);
    const sentence = supplyRunPriceSentence();
    expect(sentence).toContain("$0.02 Clash of Coins resource pack");
    expect(sentence).toContain("$0.01 AX1 quest fee");
    expect(sentence).toContain("$0.03 a run");
    const html = decode(renderToStaticMarkup(createElement(Ax1PayeeNote)));
    expect(html).toContain('data-ax1-supply-run-run-usd="0.03"');
    expect(html).toContain("$0.03 a run");
  });

  it("says the discount is undocumented in as many words, beside the list price", () => {
    const html = decode(renderToStaticMarkup(createElement(Ax1PayeeNote)));
    expect(html).toContain("The discount is undocumented.");
    expect(html).toContain("0 / 750 / 7,500 / 60,000 $AX1");
    expect(AX1_PRICES.documented.discountDocumented).toBe(false);
  });
});

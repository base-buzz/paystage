import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayeeFigure } from "@/components/board-site/PayeePageView";
import { readPayeeProfile } from "@/lib/payee-page";
import {
  AX1_KEY_LADDER,
  AX1_LIST_PRICE_USD,
  AX1_PAYEE,
  ax1KeyLevelForBalance,
  ax1PriceLadderNote,
  ax1SupplyRunNote,
  ax1VerdictPriceForBalance,
} from "@/lib/ax1-price-ladder";
import WALLETS from "./fixtures/ax1-price-ladder.json";

/**
 * #1724 -- the four AX1 price points are the $0.02 Verdict price discounted in 2.5% steps matching
 * the four $AX1 Key levels. The discount is inferred (R658), not documented, so a wallet's price is
 * only correct when it is printed beside its basis.
 */
interface WalletFixture {
  address: string;
  ax1Balance: number;
  expectedLevel: string;
  expectedPriceLabel: string;
  expectedBasis: string;
}
const wallets = WALLETS.wallets as WalletFixture[];
const k0Wallet = wallets.find((wallet) => wallet.expectedLevel === "K0")!;
const k3Wallet = wallets.find((wallet) => wallet.expectedLevel === "K3")!;

describe("#1724 the AX1 price ladder", () => {
  it("steps 2.5% off the $0.02 list price at each Key threshold", () => {
    expect(AX1_LIST_PRICE_USD).toBe(0.02);
    expect(AX1_KEY_LADDER.map((entry) => entry.minAx1)).toEqual([0, 750, 7_500, 60_000]);
    expect(AX1_KEY_LADDER.map((entry) => entry.priceUsd)).toEqual([0.02, 0.0195, 0.019, 0.0185]);
    expect(AX1_KEY_LADDER.map((entry) => entry.priceLabel)).toEqual(["$0.02", "$0.0195", "$0.019", "$0.0185"]);
    for (const entry of AX1_KEY_LADDER) {
      expect(entry.priceUsd).toBeCloseTo(AX1_LIST_PRICE_USD * (1 - 0.025 * (entry.discountPct / 2.5)), 10);
    }
  });

  it("reads a balance as the highest threshold it reaches, with boundaries inclusive", () => {
    expect(ax1KeyLevelForBalance(0).level).toBe("K0");
    expect(ax1KeyLevelForBalance(749.99).level).toBe("K0");
    expect(ax1KeyLevelForBalance(750).level).toBe("K1");
    expect(ax1KeyLevelForBalance(7_500).level).toBe("K2");
    expect(ax1KeyLevelForBalance(59_999).level).toBe("K2");
    expect(ax1KeyLevelForBalance(60_000).level).toBe("K3");
    // An absent balance is no discount, never the cheapest price.
    expect(ax1KeyLevelForBalance(Number.NaN).level).toBe("K0");
  });

  it("labels the price a K3 wallet and a K0 wallet pay, and why", () => {
    for (const wallet of wallets) {
      const price = ax1VerdictPriceForBalance(wallet.ax1Balance);
      expect(price.level, wallet.address).toBe(wallet.expectedLevel);
      expect(price.priceLabel, wallet.address).toBe(wallet.expectedPriceLabel);
      expect(price.basis, wallet.address).toBe(wallet.expectedBasis);
    }
    const k3 = ax1VerdictPriceForBalance(k3Wallet.ax1Balance);
    expect(k3.priceLabel).toBe("$0.0185");
    expect(k3.basis).toContain("7.5%");
    expect(k3.basis).toContain("inferred from the $AX1 Key ladder, not documented");

    const k0 = ax1VerdictPriceForBalance(k0Wallet.ax1Balance);
    expect(k0.priceLabel).toBe("$0.02");
    expect(k0.basis).toContain("list price");
    expect(k0.basis).toContain("no Key discount");
    expect(k0.basis).not.toBe(k3.basis);
  });

  it("renders a K3 wallet and a K0 wallet as labelled figures with their basis", () => {
    const figureFor = (wallet: WalletFixture) => {
      const price = ax1VerdictPriceForBalance(wallet.ax1Balance);
      return {
        id: `wallet-${wallet.address.slice(-2)}`,
        label: `Wallet ${wallet.address}`,
        value: price.priceLabel,
        asOf: "2026-12-19",
        note: price.basis,
      };
    };
    const html = renderToStaticMarkup(
      createElement("dl", null, createElement(PayeeFigure, { figure: figureFor(k3Wallet) }), createElement(PayeeFigure, { figure: figureFor(k0Wallet) })),
    );
    expect(html).toContain("$0.0185");
    expect(html).toContain("7.5% below the $0.02 list price -- inferred from the $AX1 Key ladder, not documented");
    expect(html).toContain("$0.02");
    expect(html).toContain("no Key discount");
  });

  it("prints the four prices beside the list price on the AX1 payee page, and the Supply Run answer", () => {
    const profile = readPayeeProfile(AX1_PAYEE)!;
    const ladder = profile.figures.find((figure) => figure.id === "ax1-price-ladder");
    const supplyRun = profile.figures.find((figure) => figure.id === "ax1-supply-run");
    expect(ladder, "the AX1 profile has no price-ladder figure").toBeTruthy();
    expect(ladder!.value).toBe("$0.02 / $0.0195 / $0.019 / $0.0185");
    expect(ladder!.note).toContain("beside the $0.02 list price");
    expect(ladder!.note).toContain("inferred from the Key ladder, not documented");
    expect(ladder!.asOf).toBe("2026-12-19");

    expect(supplyRun, "the AX1 profile has no Supply Run figure").toBeTruthy();
    expect(supplyRun!.value).toBe("none outside the 449 overlap");
    expect(supplyRun!.note).toContain("29 have no AX1 transfer");
    expect(supplyRun!.note).toContain("$0.001 dust");
    expect(supplyRun!.note).toContain("1 single-pack wallet");

    expect(ax1PriceLadderNote()).toContain("$0.0185 at K3");
    expect(ax1SupplyRunNote()).toContain("Supply Run is the 449");
  });

  it("keeps the note off every other payee", () => {
    const other = readPayeeProfile("0x480cd46e6fade651a0437deadda53d5c8e7d846a")!;
    expect(other.figures.some((figure) => figure.id === "ax1-price-ladder")).toBe(false);
    expect(other.figures.some((figure) => figure.id === "ax1-supply-run")).toBe(false);
  });
});

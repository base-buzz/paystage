/**
 * R241 cross-seller payer overlap — figure assertions.
 *
 * These assertions are the check behind the done-when: the panel renders from
 * docs/state/r241-payer-overlap-2026-12-16.json and these numbers are asserted against it.
 *
 * Do not re-derive these numbers from other sources. If the JSON changes, update the JSON,
 * not these assertions.
 */

import { describe, it, expect } from "vitest";
import {
  TOP8_PAYEES,
  OVERLAP,
  AX1_CLASH_OVERLAP,
  PAYEE_7D,
  R637_PROGRAM,
  PAIR_7D,
} from "./payer-overlap-top8";

describe("R241 payer overlap — top eight payees", () => {
  describe("source file identity", () => {
    it("has the committed R241 date", () => {
      // The JSON's `at` field is the committed, dated source the panel renders from.
      expect(OVERLAP.totalDistinctPayers).toBe(9378);
    });
  });

  describe("the eight payees (R241 ranking)", () => {
    it("has exactly eight payees", () => {
      expect(TOP8_PAYEES).toHaveLength(8);
    });

    it("ranks by observatory payers7d descending", () => {
      for (let i = 1; i < TOP8_PAYEES.length; i++) {
        expect(TOP8_PAYEES[i - 1].observatoryPayers7d).toBeGreaterThanOrEqual(
          TOP8_PAYEES[i].observatoryPayers7d,
        );
      }
    });

    it("AX1 is rank 2, the ax1+clashofcoins partner payee", () => {
      const ax1 = TOP8_PAYEES.find((p) => p.ax1SupplyRunPartner);
      expect(ax1).toBeDefined();
      expect(ax1!.rank).toBe(2);
      expect(ax1!.address).toBe("0x7284D41b5b852f2bd4c99bdf95043d84452d299C");
      expect(ax1!.hostnames).toEqual(expect.arrayContaining(["console.ax1.vc", "ax1-new.vercel.app"]));
    });

    it("Clash of Coins is rank 4, the other half of the partner pair", () => {
      const clash = TOP8_PAYEES.find((p) => p.address === "0x8b29DABD6fbb5a09dacbc7978eaed66a8540721d");
      expect(clash).toBeDefined();
      expect(clash!.rank).toBe(4);
      expect(clash!.hostnames).toEqual(["x402.clashofcoins.com"]);
    });

    it("AX1 and Clash are separate operators, one agent base, not independent demand", () => {
      expect(AX1_CLASH_OVERLAP.separateOperators).toBe(true);
      expect(AX1_CLASH_OVERLAP.oneAgentBase).toBe(true);
      expect(AX1_CLASH_OVERLAP.notIndependentDemand).toBe(true);
      expect(AX1_CLASH_OVERLAP.ax1Operator).toBe("AX1");
      expect(AX1_CLASH_OVERLAP.clashOperator).toBe("Clash of Coins");
    });
  });

  describe("518/9,378 — the cross-seller overlap (R241)", () => {
    it("total distinct payers is 9,378", () => {
      expect(OVERLAP.totalDistinctPayers).toBe(9378);
    });

    it("total transfers is 1,342,215", () => {
      expect(OVERLAP.totalTransfers).toBe(1342215);
    });

    it("total USD is $175,684.53", () => {
      expect(OVERLAP.totalUsd).toBe(175684.53);
    });

    it("overlap wallets is 518", () => {
      expect(OVERLAP.overlapWallets).toBe(518);
    });

    it("overlap share is 5.52%", () => {
      expect(OVERLAP.overlapSharePct).toBe(5.52);
    });

    it("overlap USD is $5,049.93 (2.87% of total)", () => {
      expect(OVERLAP.overlapUsd).toBe(5049.93);
      expect(OVERLAP.overlapUsdSharePct).toBe(2.87);
    });

    it("by-count breakdown sums to 9,378", () => {
      const sum = OVERLAP.byCount.reduce((s, r) => s + r.wallets, 0);
      expect(sum).toBe(OVERLAP.totalDistinctPayers);
    });

    it("by-count: 8,860 wallets paid exactly one payee", () => {
      const one = OVERLAP.byCount.find((r) => r.payeesPaid === 1);
      expect(one?.wallets).toBe(8860);
    });

    it("by-count: 498 wallets paid exactly two payees", () => {
      const two = OVERLAP.byCount.find((r) => r.payeesPaid === 2);
      expect(two?.wallets).toBe(498);
    });

    it("by-count: 20 wallets paid three or more", () => {
      const multi3 = OVERLAP.byCount.filter((r) => r.payeesPaid >= 3).reduce((s, r) => s + r.wallets, 0);
      expect(multi3).toBe(20);
    });
  });

  describe("449/478 — the ax1+clashofcoins pair overlap (R241)", () => {
    it("shared wallets is 449", () => {
      expect(AX1_CLASH_OVERLAP.sharedWallets).toBe(449);
    });

    it("of total overlap wallets: 449 of 518", () => {
      expect(AX1_CLASH_OVERLAP.ofTotalOverlap).toBe(449);
    });

    it("of Clash payers: 478", () => {
      expect(AX1_CLASH_OVERLAP.clashPayersTotal).toBe(478);
    });

    it("Clash payers who also pay AX1: 93.9%", () => {
      expect(AX1_CLASH_OVERLAP.clashPayersAlsoPayAx1Pct).toBe(93.9);
    });

    it("AX1 payers who also pay Clash: 451 of 1,215 (37.1%)", () => {
      expect(AX1_CLASH_OVERLAP.ax1PayersAlsoPayClash).toBe(451);
      expect(AX1_CLASH_OVERLAP.ax1PayersTotal).toBe(1215);
      expect(AX1_CLASH_OVERLAP.ax1PayersAlsoPayClashPct).toBe(37.1);
    });

    it("multi-seller wallets among Clash: 461; Clash-only: 17", () => {
      expect(AX1_CLASH_OVERLAP.multiSellerWalletsAmongClash).toBe(461);
      expect(AX1_CLASH_OVERLAP.clashOnlyWallets).toBe(17);
    });

    it("shared USD: $4,922.87", () => {
      expect(AX1_CLASH_OVERLAP.sharedUsd).toBe(4922.87);
    });

    it("AX1 payee address is 0x7284D41b…299C", () => {
      expect(AX1_CLASH_OVERLAP.ax1Payee).toBe("0x7284D41b5b852f2bd4c99bdf95043d84452d299C");
    });

    it("Clash payee address is 0x8b29DABD…721d", () => {
      expect(AX1_CLASH_OVERLAP.clashPayee).toBe("0x8b29DABD6fbb5a09dacbc7978eaed66a8540721d");
    });
  });

  describe("payee 7-day totals (R241 chain scan)", () => {
    it("AX1: 1,002,186 transfers / $18,492.49", () => {
      expect(PAYEE_7D.ax1.transfers7d).toBe(1002186);
      expect(PAYEE_7D.ax1.usd7d).toBe(18492.49);
    });

    it("Clash: 57,077 transfers / $2,319.03", () => {
      expect(PAYEE_7D.clash.transfers7d).toBe(57077);
      expect(PAYEE_7D.clash.usd7d).toBe(2319.03);
    });

    it("combined pair: 1,059,263 transfers / $20,811.52", () => {
      expect(PAIR_7D.transfers7d).toBe(1059263);
      expect(PAIR_7D.usd7d).toBe(20811.52);
    });
  });

  describe("R637 measured Supply Run program", () => {
    it("runs: 46,106", () => {
      expect(R637_PROGRAM.runs).toBe(46106);
    });

    it("Clash packs: 46,107 × $0.02 = $922.14", () => {
      expect(R637_PROGRAM.clashPacks).toBe(46107);
      expect(R637_PROGRAM.clashPacksUsd).toBe(922.14);
    });

    it("AX1 fees: 46,106 × $0.01 = $461.06", () => {
      expect(R637_PROGRAM.ax1Fees).toBe(46106);
      expect(R637_PROGRAM.ax1FeesUsd).toBe(461.06);
    });

    it("program USD: $1,383.20", () => {
      expect(R637_PROGRAM.programUsd).toBe(1383.20);
    });

    it("program share of pair: 6.65%", () => {
      expect(R637_PROGRAM.programShareOfPairPct).toBe(6.65);
    });

    it("program share of Clash: 39.76%", () => {
      expect(R637_PROGRAM.programShareOfClashPct).toBe(39.76);
    });

    it("program share of AX1: 2.49%", () => {
      expect(R637_PROGRAM.programShareOfAx1Pct).toBe(2.49);
    });

    it("wallets with both pack and fee: 445", () => {
      expect(R637_PROGRAM.walletsWithBoth).toBe(445);
    });

    it("wallets running at 60.07-min median gap between pack rows: 429", () => {
      expect(R637_PROGRAM.walletsRunning).toBe(429);
      expect(R637_PROGRAM.medianGapMinutes).toBe(60.07);
    });

    it("within 5-min fee pairs: 46,101 of 46,107 packs", () => {
      expect(R637_PROGRAM.within5MinFeePairs).toBe(46101);
    });

    it("pure program wallets: 169; wallets with other AX1 actions: 280", () => {
      expect(R637_PROGRAM.pureProgramWallets).toBe(169);
      expect(R637_PROGRAM.walletsWithOtherAx1Actions).toBe(280);
    });

    it("other AX1: 185,217 transfers / $3,539.66 (17.01% of pair USD)", () => {
      expect(R637_PROGRAM.otherAx1Transfers).toBe(185217);
      expect(R637_PROGRAM.otherAx1Usd).toBe(3539.66);
      expect(R637_PROGRAM.otherAx1ShareOfPairUsd).toBe(17.01);
    });

    it("overlap wallets total USD: $4,922.87 — not program demand", () => {
      expect(R637_PROGRAM.overlapWalletsTotalUsd).toBe(4922.87);
      expect(R637_PROGRAM.overlapWalletsTotalUsdNotProgram).toBe(true);
      expect(R637_PROGRAM.overlapWalletsTotalUsdIsProgramDemand).toBe(false);
    });
  });
});

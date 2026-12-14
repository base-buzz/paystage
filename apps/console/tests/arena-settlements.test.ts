import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StandingsPanel } from "@/components/arena/ArenaPanels";
import {
  NO_SELLER_SETTLEMENT,
  arenaSellerPath,
  deriveSellerTape,
  deriveStandings,
  usd,
} from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

/**
 * #998: the leaderboard row is a claim about settlements, so each row links to the settlements behind it.
 *
 * The three assertions this file exists for:
 *
 *  1. the tape's summed value equals the row's 7-day figure (not a second derivation);
 *  2. a settlement with no payer says `unknown` in both the label and the payer label;
 *  3. a seller with no labelled settlement says so — `unknown`, never `$0.00` and never a zero count.
 */

const SRC = new URL("../src/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

const NOW = Date.parse("2026-12-02T00:00:00Z");
const HOUR = 3_600_000;
const SELLER_PAYEE = "0x1111111111111111111111111111111111111111";
const SECOND_PAYEE = "0x2222222222222222222222222222222222222222";

function market(): MarketView {
  const row = (rank: number, host: string, payees: string[]) => ({
    rank,
    host,
    name: null,
    settlements7d: 1,
    payers7d: 1,
    income7dUsd: 1,
    networks: ["base"],
    base: true,
    checkedAt: null,
    provenance: ["observatory"],
    payees,
    indexed: null,
    heat: null,
  });
  return {
    now: NOW,
    source: "test",
    rows: [row(1, "seller.example", [SELLER_PAYEE]), row(2, "other.example", [SECOND_PAYEE]), row(3, "empty.example", ["0x3333333333333333333333333333333333333333"])],
    summary: {
      marketSellers: 3,
      ranked: 3,
      withKnownPayee: 3,
      withoutPayee: 0,
      indexSettlements7d: 4,
      indexAttributed7d: 4,
      indexDropped7d: 0,
      truncated: false,
      settledLastHour: 0,
      hot: [],
    },
  } as unknown as MarketView;
}

function settlement(over: Partial<Settlement> = {}): Settlement {
  return {
    tx: `0x${"a".repeat(64)}`,
    at: NOW - HOUR,
    payee: SELLER_PAYEE,
    payer: "0x4444444444444444444444444444444444444444",
    amountUsd: 1,
    provenance: "operator-agent",
    ...over,
  };
}

const EXTERNAL = settlement({
  tx: `0x${"a".repeat(64)}`,
  at: NOW - HOUR,
  payee: SELLER_PAYEE,
  payer: "0x4444444444444444444444444444444444444444",
  amountUsd: 1.5,
  provenance: "operator-agent",
});
const SELF_FUNDED = settlement({
  tx: `0x${"b".repeat(64)}`,
  at: NOW - 2 * HOUR,
  payee: SELLER_PAYEE,
  payer: SELLER_PAYEE,
  amountUsd: 0.5,
  provenance: "our-probe",
});
const UNKNOWN_PAYER = settlement({
  tx: `0x${"c".repeat(64)}`,
  at: NOW - 3 * HOUR,
  payee: SELLER_PAYEE,
  payer: null,
  amountUsd: 2,
  provenance: "unknown-agent",
});
const OTHER_SELLER = settlement({
  tx: `0x${"d".repeat(64)}`,
  at: NOW - HOUR,
  payee: SECOND_PAYEE,
  payer: "0x5555555555555555555555555555555555555555",
  amountUsd: 0.25,
  provenance: "dev-loadgen",
});
const OUTSIDE_WINDOW = settlement({
  tx: `0x${"e".repeat(64)}`,
  at: NOW - 8 * 24 * HOUR,
  payee: SELLER_PAYEE,
  amountUsd: 9,
});

const SETTLEMENTS = [EXTERNAL, SELF_FUNDED, UNKNOWN_PAYER, OTHER_SELLER, OUTSIDE_WINDOW];

describe("the tape is the row's 7-day figure", () => {
  it("sums the tape to the leaderboard row's figure and count", () => {
    const row = deriveStandings(SETTLEMENTS, market(), NOW).find((standing) => standing.host === "seller.example");
    const tape = deriveSellerTape(SETTLEMENTS, market(), "seller.example", NOW);

    expect(row).toBeDefined();
    expect(row!.settlements7d).toBe(3);
    expect(row!.usd7d).toBe(4);
    expect(tape.settlements).toBe(row!.settlements7d);
    expect(tape.totalUsd).toBe(row!.usd7d);
    expect(tape.tape.reduce((sum, line) => sum + line.amountUsd, 0)).toBe(row!.usd7d);
  });

  it("keeps each line's transaction, date, amount, label and payer label", () => {
    const tape = deriveSellerTape(SETTLEMENTS, market(), "seller.example", NOW);
    expect(tape.tape.map((line) => line.tx)).toEqual([EXTERNAL.tx, SELF_FUNDED.tx, UNKNOWN_PAYER.tx]);
    expect(tape.tape.map((line) => line.provenance)).toEqual(["external", "self-funded", "unknown"]);
    expect(tape.tape.map((line) => line.payerLabel)).toEqual(["operator-agent", "our-probe", "unknown"]);
    expect(tape.tape.map((line) => line.amountUsd)).toEqual([1.5, 0.5, 2]);
    expect(tape.tape.map((line) => line.at)).toEqual([EXTERNAL.at, SELF_FUNDED.at, UNKNOWN_PAYER.at]);
    // The same split the row prints, in dollars.
    expect(tape.externalUsd).toBe(1.5);
    expect(tape.selfFundedUsd).toBe(0.5);
    expect(tape.unknownUsd).toBe(2);
  });

  it("drops a settlement outside the 7-day window from both the row and the tape", () => {
    const row = deriveStandings(SETTLEMENTS, market(), NOW).find((standing) => standing.host === "seller.example");
    const tape = deriveSellerTape(SETTLEMENTS, market(), "seller.example", NOW);
    expect(row!.usd7d).toBe(4);
    expect(tape.totalUsd).toBe(4);
    expect(tape.tape.some((line) => line.tx === OUTSIDE_WINDOW.tx)).toBe(false);
  });
});

describe("a missing payer says unknown in both labels", () => {
  it("labels an unrecorded payer unknown and never folds it into either side", () => {
    const tape = deriveSellerTape(SETTLEMENTS, market(), "seller.example", NOW);
    const line = tape.tape.find((entry) => entry.tx === UNKNOWN_PAYER.tx)!;
    expect(line.payer).toBeNull();
    expect(line.provenance).toBe("unknown");
    expect(line.payerLabel).toBe("unknown");
    expect(tape.unknownUsd).toBe(2);
    expect(tape.externalUsd).toBe(1.5);
    expect(tape.selfFundedUsd).toBe(0.5);
    // The unknown amount is still inside the total, never silently added to a side.
    expect((tape.externalUsd ?? 0) + (tape.selfFundedUsd ?? 0) + (tape.unknownUsd ?? 0)).toBe(tape.totalUsd);
  });
});

describe("a host with no labelled settlement says so, never zero", () => {
  it("returns unknown figures rather than a zero", () => {
    const tape = deriveSellerTape(SETTLEMENTS, market(), "empty.example", NOW);
    expect(tape.settlements).toBeNull();
    expect(tape.totalUsd).toBeNull();
    expect(tape.externalUsd).toBeNull();
    expect(tape.selfFundedUsd).toBeNull();
    expect(tape.unknownUsd).toBeNull();
    expect(tape.tape).toEqual([]);
    expect(usd(tape.totalUsd)).toBe("unknown");
    expect(usd(tape.totalUsd)).not.toBe("$0.00");
  });

  it("renders the sentence, not a zero, on the seller page", () => {
    const page = read("app/arena/seller/[host]/page.tsx");
    expect(page).toContain("NO_SELLER_SETTLEMENT");
    expect(page).toContain('{unavailable ? (');
    expect(page).toContain("deriveSellerTape");
    expect(page).toContain("params: Promise<{ host: string }>");
    expect(page).not.toContain("0 settlements");
  });
});

describe("every leaderboard row links to its tape", () => {
  it("renders the host as a link to /arena/seller/<host> with the row's 7-day figure", () => {
    const standings = deriveStandings(SETTLEMENTS, market(), NOW);
    const html = renderToStaticMarkup(createElement(StandingsPanel, { standings, now: NOW, unavailable: false }));

    for (const row of standings) {
      expect(html).toContain(`href="${arenaSellerPath(row.host)}"`);
      expect(html).toContain(`data-arena-seller="${row.host}"`);
    }
    expect(html).toContain("3 settlements · $4.00 · 7d");
    expect(html).toContain("1 settlement · $0.25 · 7d");
  });

  it("keeps the path builder and the row in one place", () => {
    const panels = read("components/arena/ArenaPanels.tsx");
    expect(panels).toContain("arenaSellerPath(row.host)");
    expect(panels).toContain("data-arena-seller={row.host}");
    expect(panels).not.toMatch(/<span className="arena-standing-host">\{row\.host\}<\/span>/);
  });
});

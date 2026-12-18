import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StandingsPanel } from "@/components/arena/ArenaPanels";
import { LeaderboardColumn } from "@/components/deck/LeaderboardColumn";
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
const FUTURE = settlement({
  tx: `0x${"f".repeat(64)}`,
  at: NOW + HOUR,
  payee: SELLER_PAYEE,
  amountUsd: 7,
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
    const rows = [...SETTLEMENTS, FUTURE];
    const row = deriveStandings(rows, market(), NOW).find((standing) => standing.host === "seller.example");
    const tape = deriveSellerTape(rows, market(), "seller.example", NOW);
    expect(row!.usd7d).toBe(4);
    expect(tape.totalUsd).toBe(4);
    expect(tape.tape.some((line) => line.tx === OUTSIDE_WINDOW.tx)).toBe(false);
    // A timestamp after `now` is not in the last seven days either; including it would inflate both figures.
    expect(tape.tape.some((line) => line.tx === FUTURE.tx)).toBe(false);
  });

  it("attributes a payee shared by two hosts to the same one on the row and on the tape", () => {
    const shared = market();
    shared.rows = [
      { ...shared.rows[0], host: "first.example", payees: [SELLER_PAYEE] },
      { ...shared.rows[1], host: "second.example", payees: [SELLER_PAYEE] },
    ];
    const standings = deriveStandings(SETTLEMENTS, shared, NOW);
    const second = standings.find((standing) => standing.host === "second.example");
    const secondTape = deriveSellerTape(SETTLEMENTS, shared, "second.example", NOW);
    const firstTape = deriveSellerTape(SETTLEMENTS, shared, "first.example", NOW);

    expect(standings.some((standing) => standing.host === "first.example")).toBe(false);
    expect(secondTape.totalUsd).toBe(second!.usd7d);
    expect(firstTape.settlements).toBeNull();
    expect(usd(firstTape.totalUsd)).toBe("unknown");
  });
});

describe("a missing payer says unknown in both labels", () => {
  it("labels an unrecorded payer unknown and never folds it into either side", () => {
    const row = deriveStandings(SETTLEMENTS, market(), NOW).find(
      (standing) => standing.host === "seller.example",
    );
    const tape = deriveSellerTape(SETTLEMENTS, market(), "seller.example", NOW);
    const line = tape.tape.find((entry) => entry.tx === UNKNOWN_PAYER.tx)!;
    expect(line.payer).toBeNull();
    expect(line.provenance).toBe("unknown");
    expect(line.payerLabel).toBe("unknown");
    // The row's composition carries the same unknown settlement the tape labels.
    expect(row!.split.unknown).toBe(1);
    expect(row!.settlements7d).toBe(tape.settlements);
    expect(tape.unknownUsd).toBe(2);
    expect(tape.externalUsd).toBe(1.5);
    expect(tape.selfFundedUsd).toBe(0.5);
    // The unknown amount is still inside the total, never silently added to a side.
    expect((tape.externalUsd ?? 0) + (tape.selfFundedUsd ?? 0) + (tape.unknownUsd ?? 0)).toBe(tape.totalUsd);
  });

  it("says unknown, not zero, when the index or the seller cannot be read", () => {
    const noIndex = deriveSellerTape(null, market(), "seller.example", NOW);
    const noSeller = deriveSellerTape(SETTLEMENTS, market(), "not-a-listed-host.example", NOW);
    for (const tape of [noIndex, noSeller]) {
      expect(tape.settlements).toBeNull();
      expect(tape.totalUsd).toBeNull();
      expect(usd(tape.totalUsd)).toBe("unknown");
      expect(usd(tape.totalUsd)).not.toBe("$0.00");
    }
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
    const blocks = html.split('<li class="arena-standing"').slice(1);

    // Pair every row's own link with its own figure, so a swapped or duplicated link cannot pass.
    expect(blocks.length).toBe(standings.length);
    for (const row of standings) {
      const block = blocks.find((candidate) => candidate.includes(`data-arena-seller="${row.host}"`));
      expect(block, `no leaderboard block for ${row.host}`).toBeDefined();
      expect(block).toContain(`href="${arenaSellerPath(row.host)}"`);
      expect(block).toContain(`${row.settlements7d} settlement`);
      expect(block).toContain(usd(row.usd7d));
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

  it("renders the deck leaderboard's real rows with each host linked to its tape", () => {
    const standings = deriveStandings(SETTLEMENTS, market(), NOW);
    const html = renderToStaticMarkup(createElement(LeaderboardColumn, { standings, now: NOW }));
    const rows = html.split('<li class="deck-row"').slice(1);
    expect(rows.length).toBe(standings.length);
    for (const row of standings) {
      const block = rows.find((candidate) => candidate.includes(`data-row-host="${row.host}"`));
      expect(block, `no deck row for ${row.host}`).toBeDefined();
      expect(block).toContain(`href="${arenaSellerPath(row.host)}"`);
      expect(block).toContain(usd(row.usd7d));
      expect(block).not.toContain('data-mock="true"');
    }
    // The deck ladder is the page's leaderboard, so the mock sample rows are not rendered when real standings arrive.
    expect(html).not.toContain('aria-label="Standings (sample)"');
  });
});

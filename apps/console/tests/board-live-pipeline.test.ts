/**
 * The pipeline's rules (#632), pinned where they can be checked without a browser.
 *
 * Three of them are the ones a poll gets wrong: **an unchanged window renders nothing** (a card that re-animates on every tick is a timer pretending to be data),
 * **the strip never implies fresher data than it has** (the age label is derived from the capture time, not from the moment of the poll), and **the five totals
 * are compared by value, so a fresh object with the same numbers is not a change**.
 */
import { describe, expect, it } from "vitest";

import { ageLabelFor, pollChanged, sameTotals, shortAddress } from "../src/components/board-site/BoardLivePipeline";

const TOTALS = { transfers1h: 179, cards: 113, usdc: 32.964331000000115, addresses: 26, buyers: 38 };

describe("the pipeline's age label", () => {
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

  it("says just now under two minutes", () => {
    expect(ageLabelFor(at(0))).toBe("captured just now");
  });

  it("counts minutes, then hours, then days", () => {
    expect(ageLabelFor(at(30))).toBe("captured 30 min ago");
    expect(ageLabelFor(at(5 * 60))).toBe("captured 5h ago");
    expect(ageLabelFor(at(72 * 60))).toBe("captured 3d ago");
  });

  it("never claims freshness it cannot derive", () => {
    expect(ageLabelFor("not a date")).toBe("capture time unknown");
  });
});

describe("no element loops without a data change", () => {
  const loaded = { loaded: true, generatedAt: "2026-12-03T14:37:36.827Z", totals: TOTALS };

  it("treats the first successful poll as a change, so the strip can say it is live", () => {
    expect(pollChanged({ loaded: false, generatedAt: null, totals: null }, { cards: [], generatedAt: loaded.generatedAt, totals: TOTALS })).toBe(true);
  });

  it("returns false for an empty poll over the same snapshot, so nothing re-renders", () => {
    expect(pollChanged(loaded, { cards: [], generatedAt: loaded.generatedAt, totals: { ...TOTALS } })).toBe(false);
  });

  it("returns true when a settlement arrives, even if the totals object is recreated", () => {
    expect(pollChanged(loaded, { cards: [{ tx: "0xabc" }], generatedAt: loaded.generatedAt, totals: { ...TOTALS } })).toBe(true);
  });

  it("returns true when the snapshot moved, because a new window is a real change", () => {
    expect(pollChanged(loaded, { cards: [], generatedAt: "2026-12-03T14:40:00.000Z", totals: TOTALS })).toBe(true);
  });

  it("returns true when a count changes but no card does", () => {
    expect(pollChanged(loaded, { cards: [], generatedAt: loaded.generatedAt, totals: { ...TOTALS, buyers: 39 } })).toBe(true);
  });
});

describe("the five totals are compared by value", () => {
  it("accepts a recreated object with the same five numbers", () => {
    expect(sameTotals(TOTALS, { ...TOTALS })).toBe(true);
  });

  it("rejects a changed number and the absent case", () => {
    expect(sameTotals(TOTALS, { ...TOTALS, transfers1h: 180 })).toBe(false);
    expect(sameTotals(null, TOTALS)).toBe(false);
  });
});

describe("who paid, on the card", () => {
  it("shortens an address so two of them can be told apart", () => {
    expect(shortAddress("0xC64A71E150Cd21EBC4b12695850bED6B067743Bc")).toBe("0xC64A…43Bc");
  });

  it("leaves a short value alone rather than cutting it to nothing", () => {
    expect(shortAddress("0xabc123")).toBe("0xabc123");
  });
});

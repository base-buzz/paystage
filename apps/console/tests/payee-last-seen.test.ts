/**
 * Per-payee observation: entry and exit vs window turnover (#1124).
 *
 * The fixture the row names: a payee present at T, absent at T+1, present at T+3 must render as "absent from
 * window" at T+1 and "observed again after a gap" at T+3 — never "gone" then "new". The turnover block above
 * the observation block may still say the payee is out of today's set; that is a set change, not a departure.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketSupplyPanel } from "@/components/MarketSupplyPanel";
import {
  PAYEE_OBSERVATION_DAYS,
  buildPayeeEntryExit,
  payeeEntryExitMetrics,
  payeeEntryExitSummary,
} from "@/lib/market-series";
import type { MarketSupplyRow } from "@/lib/market-demand";

/** A supply row shaped the way the collector writes one. */
function supply(run_date: string, overrides: Partial<MarketSupplyRow> = {}): MarketSupplyRow {
  return {
    run_date,
    resources: 500,
    accepts: 100,
    payees: 2,
    hosts: 12,
    top_payees: [{ payee: "0xa", accepts: 30, resources: 30, hosts: 2 }],
    payee_set: ["0xa", "0xb"],
    ...overrides,
  };
}

/** T, T+1, T+3: the exact gap the row was filed for. T+2 has no row. */
const T = "2026-12-10";
const T1 = "2026-12-11";
const T3 = "2026-12-13";
const gapped: MarketSupplyRow[] = [
  supply(T, { payees: 2, payee_set: ["0xa", "0xb"] }),
  supply(T1, { payees: 1, payee_set: ["0xb"] }),
  supply(T3, { payees: 2, payee_set: ["0xa", "0xb"] }),
];

const names = (list: Array<{ payee: string }>): string[] => list.map((entry) => entry.payee);
const line = (markup: string, kind: string): string | null =>
  new RegExp(`<p data-payee-line="${kind}"[^>]*>([\\s\\S]*?)</p>`).exec(markup)?.[1] ?? null;

describe("per-payee observation: entry and exit are not window turnover", () => {
  it("reads the T / T+1 / T+3 fixture as absent from window, not gone", () => {
    const atT1 = buildPayeeEntryExit(gapped.slice(0, 2), gapped[1]);
    expect(atT1.asOf).toBe(T1);
    expect(names(atT1.absentFromWindow)).toEqual(["0xa"]);
    expect(names(atT1.noObservation)).toEqual([]);
    expect(names(atT1.firstObserved)).toEqual([]);
    expect(names(atT1.returned)).toEqual([]);
    expect(atT1.absentFromWindow[0]).toMatchObject({
      payee: "0xa",
      firstSeen: T,
      lastSeen: T,
      daysSeen: 1,
      present: false,
    });
    expect(atT1.exitDays).toBe(PAYEE_OBSERVATION_DAYS);
  });

  it("reads the same payee as observed again after a gap at T+3, not new", () => {
    const atT3 = buildPayeeEntryExit(gapped, gapped[2]);
    expect(atT3.asOf).toBe(T3);
    expect(names(atT3.returned)).toEqual(["0xa"]);
    expect(names(atT3.firstObserved)).toEqual([]);
    expect(names(atT3.absentFromWindow)).toEqual([]);
    expect(atT3.returned[0]).toMatchObject({
      payee: "0xa",
      firstSeen: T,
      lastSeen: T3,
      daysSeen: 2,
      present: true,
    });
    // 0xb was in every readable day; it is neither returning nor first observed.
    expect(names(atT3.returned)).not.toContain("0xb");
    expect(names(atT3.firstObserved)).not.toContain("0xb");
  });

  it("calls a payee absent from every earlier readable day first observed, and counts the left-censored", () => {
    const rows = [
      supply(T, { payees: 1, payee_set: ["0xa"] }),
      supply(T1, { payees: 2, payee_set: ["0xa", "0xnew"] }),
    ];
    const observation = buildPayeeEntryExit(rows, rows[1]);
    expect(observation.entryReadable).toBe(true);
    expect(names(observation.firstObserved)).toEqual(["0xnew"]);
    expect(observation.firstObserved[0]?.firstSeen).toBe(T1);
    expect(observation.censoredFirstSeen).toBe(1);
  });

  it("does not invent a first observation from a single readable day", () => {
    const one = [supply(T, { payees: 1, payee_set: ["0xa"] })];
    const observation = buildPayeeEntryExit(one, one[0]);
    expect(observation.entryReadable).toBe(false);
    expect(names(observation.firstObserved)).toEqual([]);
    expect(observation.censoredFirstSeen).toBe(1);
    const markup = renderToStaticMarkup(createElement(MarketSupplyPanel, { rows: one, reason: null }));
    expect(markup).toContain("cannot be established");
  });

  it("treats no observation in N days as the only exit, with an exact boundary", () => {
    const boundary = buildPayeeEntryExit(
      [
        supply("2026-12-01", { payees: 2, payee_set: ["0xa", "0xb"] }),
        supply("2026-12-02", { payees: 1, payee_set: ["0xb"] }),
        supply("2026-12-08", { payees: 1, payee_set: ["0xb"] }),
      ],
      supply("2026-12-08", { payees: 1, payee_set: ["0xb"] }),
    );
    // 12-01 -> 12-08 is exactly 7 days: still absent from the window, not "no observation".
    expect(names(boundary.absentFromWindow)).toEqual(["0xa"]);
    expect(names(boundary.noObservation)).toEqual([]);

    const past = buildPayeeEntryExit(
      [
        supply("2026-12-01", { payees: 2, payee_set: ["0xa", "0xb"] }),
        supply("2026-12-02", { payees: 1, payee_set: ["0xb"] }),
        supply("2026-12-09", { payees: 1, payee_set: ["0xb"] }),
      ],
      supply("2026-12-09", { payees: 1, payee_set: ["0xb"] }),
    );
    expect(names(past.noObservation)).toEqual(["0xa"]);
    expect(past.noObservation[0]?.lastSeen).toBe("2026-12-01");
  });

  it("does not count a missing row as an absence", () => {
    const rows = [
      supply(T, { payees: 1, payee_set: ["0xa"] }),
      // no T+1 row at all
      supply(T3, { payees: 1, payee_set: ["0xa"] }),
    ];
    const observation = buildPayeeEntryExit(rows, rows[1]);
    expect(names(observation.returned)).toEqual([]);
    expect(names(observation.firstObserved)).toEqual([]);
    expect(observation.observedDays).toBe(2);
  });

  it("refuses an unreadable latest set instead of calling every payee gone", () => {
    const rows = [
      supply(T, { payees: 1, payee_set: ["0xa"] }),
      supply(T1, { payees: 99, payee_set: [] }),
    ];
    const observation = buildPayeeEntryExit(rows, rows[1]);
    expect(observation.reason).toContain("no readable payee set");
    expect(observation.absentFromWindow).toEqual([]);
    expect(observation.noObservation).toEqual([]);
    expect(payeeEntryExitSummary(observation)).not.toContain("gone");
  });

  it("renders 'absent from window' and the rolling-window caveat at T+1, with no 'gone'", () => {
    const markup = renderToStaticMarkup(
      createElement(MarketSupplyPanel, { rows: gapped.slice(0, 2), reason: null }),
    );
    expect(markup).toContain('data-payee-absent="1"');
    expect(markup).toContain('data-payee-first-observed="0"');
    expect(markup).toContain('data-payee-returned="0"');
    expect(markup).toContain("Absent from window");
    expect(line(markup, "absent-from-window")).toContain("0xa");
    expect(line(markup, "no-observation")).toBeNull();
    // The words the fixture must not use for this payee.
    expect(markup).not.toContain("Gone");
    expect(markup).not.toMatch(/\bNew:\s/);
    // The caveat the row asks for, in the turnover block.
    expect(markup).toContain("a payee whose payments fall out of the 7-day window has not left");
  });

  it("renders 'observed again after a gap' at T+3, not 'first observed'", () => {
    const markup = renderToStaticMarkup(
      createElement(MarketSupplyPanel, { rows: gapped, reason: null }),
    );
    expect(markup).toContain('data-payee-returned="1"');
    expect(markup).toContain('data-payee-first-observed="0"');
    expect(line(markup, "returned")).toContain("0xa");
    expect(line(markup, "first-observed")).toBeNull();
    expect(markup).not.toContain("Gone");
    expect(markup).toContain("a payee whose payments fall out of the 7-day window has not left");
  });

  it("prints the observation sentence without the words gone or new", () => {
    const atT1 = buildPayeeEntryExit(gapped.slice(0, 2), gapped[1]);
    const sentence = payeeEntryExitSummary(atT1);
    expect(sentence).toContain("absent from window");
    expect(sentence).not.toContain("gone");
    expect(sentence).not.toContain("new payee");
    // The panel renders the four metrics separately so a wrapped line cannot end in a stray separator.
    expect(payeeEntryExitMetrics(atT1)).toHaveLength(4);
    expect(payeeEntryExitMetrics(atT1)[2]).toBe("1 payee absent from window");
  });
});

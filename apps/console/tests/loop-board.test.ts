import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LoopBoardPanel } from "@/components/LoopBoardPanel";
import {
  LOOP_BOARD,
  LOOP_BOARD_SCHEMA,
  assertSeparateDates,
  closureSentence,
  sourcesSentence,
  witnessFloorSentence,
  type LoopBoardRecord,
} from "@/lib/loop-board";

/**
 * #981: the board shows two figures, each with the date **it** was measured.
 *
 * These are guards, not a description of the current file:
 *  - either figure rendered without a date is a number nobody can date;
 *  - the two dates collapsed into one is the failure the row was filed for — the snapshot and the witness
 *    baseline were taken a day apart and must stay separate;
 *  - the closure count must re-count from the committed snapshot, and the witness floor must match the
 *    committed baseline. The sources are outside the repo, so a runner without /work/ops prints a skip
 *    rather than pretending the comparison passed; the rendered-block checks run everywhere.
 */

const SNAPSHOT_PATH = process.env.LOOP_SNAPSHOT_PATH ?? "/work/ops/docs/state/loop-snapshot.json";
const BASELINE_PATH = process.env.CLOSURES_BASELINE_PATH ?? "/work/ops/docs/state/closures-baseline.json";

const clone = (): LoopBoardRecord => JSON.parse(JSON.stringify(LOOP_BOARD)) as LoopBoardRecord;

const html = () => renderToStaticMarkup(createElement(LoopBoardPanel));

describe("the board block renders two figures, each with its own date", () => {
  it("puts both sentences and both dates in the block", () => {
    const rendered = html();
    expect(rendered).toContain(closureSentence());
    expect(rendered).toContain(witnessFloorSentence());
    expect(rendered).toContain(LOOP_BOARD.closure.measuredAt);
    expect(rendered).toContain(LOOP_BOARD.witnessFloor.measuredAt);
    expect(rendered).toContain(`<time dateTime="${LOOP_BOARD.closure.measuredAt}">`);
    expect(rendered).toContain(`<time dateTime="${LOOP_BOARD.witnessFloor.measuredAt}">`);
  });

  it("says `measured` twice — once per figure — and never a single `as of`", () => {
    const rendered = html();
    expect((rendered.match(/measured /g) ?? []).length).toBe(2);
    expect(rendered.toLowerCase()).not.toContain("as of");
  });

  it("labels the witness figure a floor, not a count of good closures", () => {
    expect(html()).toContain("a floor, not a count of good closures");
    expect(html()).toContain("may fall and must not rise");
  });

  it("names both source artefacts so a reader can find the derivation", () => {
    const rendered = html();
    expect(rendered).toContain("loop-snapshot.json");
    expect(rendered).toContain("closures-baseline.json");
    expect(rendered).toContain(sourcesSentence());
    expect(LOOP_BOARD.schema).toBe(LOOP_BOARD_SCHEMA);
  });
});

describe("a figure cannot render without its date", () => {
  it("refuses a closure count with no measurement date", () => {
    const record = clone();
    record.closure.measuredAt = "";
    expect(() => closureSentence(record)).toThrow(/closure count has no measurement date/i);
  });

  it("refuses a witness floor with no measurement date", () => {
    const record = clone();
    record.witnessFloor.measuredAt = "";
    expect(() => witnessFloorSentence(record)).toThrow(/witness floor has no measurement date/i);
  });

  it("refuses to render a block from a record with a missing date", () => {
    const record = clone();
    record.closure.measuredAt = "";
    expect(() => renderToStaticMarkup(createElement(LoopBoardPanel, { record }))).toThrow(/no measurement date/i);
  });
});

describe("the two dates are never merged into one", () => {
  it("refuses a record whose closure and witness dates are equal", () => {
    const record = clone();
    record.witnessFloor.measuredAt = record.closure.measuredAt;
    expect(() => assertSeparateDates(record)).toThrow(/one date|separately|merges/i);
    expect(() => closureSentence(record)).toThrow();
    expect(() => witnessFloorSentence(record)).toThrow();
  });

  it("refuses to render a block from a merged-date record", () => {
    const record = clone();
    record.closure.measuredAt = record.witnessFloor.measuredAt;
    expect(() => renderToStaticMarkup(createElement(LoopBoardPanel, { record }))).toThrow();
  });

  it("keeps the three date fields consistent with the artefacts they name", () => {
    expect(LOOP_BOARD.generatedFrom.closure.at).toBe(LOOP_BOARD.closure.measuredAt);
    expect(LOOP_BOARD.generatedFrom.witnessFloor.recordedAt).toBe(LOOP_BOARD.witnessFloor.measuredAt);
    expect(LOOP_BOARD.closure.measuredAt).not.toBe(LOOP_BOARD.witnessFloor.measuredAt);
  });
});

describe("the figures re-derive from the committed artefacts", () => {
  it("counts closed rows fresh from the snapshot, and dates them by the snapshot's at", () => {
    if (!existsSync(SNAPSHOT_PATH)) {
      console.warn(`loop board: skipped the snapshot count — ${SNAPSHOT_PATH} is absent on this runner`);
      return;
    }
    const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as {
      at: string;
      rows: Record<string, { state?: string }>;
    };
    const rows = Object.values(snapshot.rows);
    const closed = rows.filter((row) => row.state === "closed").length;
    expect(LOOP_BOARD.closure.closed, "published closed rows must re-count from the snapshot").toBe(closed);
    expect(LOOP_BOARD.closure.total, "published total rows must be the snapshot's row count").toBe(rows.length);
    expect(LOOP_BOARD.closure.measuredAt, "the closure date must be the snapshot's own `at`").toBe(snapshot.at);
  });

  it("matches the witness floor to the committed baseline, including its date", () => {
    if (!existsSync(BASELINE_PATH)) {
      console.warn(`loop board: skipped the baseline comparison — ${BASELINE_PATH} is absent on this runner`);
      return;
    }
    const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as {
      recordedAt: string;
      struck: number;
      unwitnessed: number;
    };
    expect(LOOP_BOARD.witnessFloor.struck, "the struck count must match the committed baseline").toBe(baseline.struck);
    expect(LOOP_BOARD.witnessFloor.unwitnessed, "the unwitnessed count must match the committed baseline").toBe(
      baseline.unwitnessed,
    );
    expect(LOOP_BOARD.witnessFloor.measuredAt, "the floor's date must be the baseline's `recordedAt`").toBe(
      baseline.recordedAt,
    );
    expect(LOOP_BOARD.witnessFloor.witnessed).toBe(baseline.struck - baseline.unwitnessed);
  });
});

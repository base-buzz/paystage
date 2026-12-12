import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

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
 *    baseline were taken apart and must stay separate;
 *  - the closure count must re-count from the committed snapshot, and the witness floor must match the
 *    committed baseline. The sources are outside the repo, so a runner without /work/ops prints a skip
 *    rather than pretending the comparison passed; the rendered-block checks run everywhere;
 *  - the generator's `--check` must skip (not redden) when /work/ops is absent, and must exit 1 on a stale
 *    committed artefact.
 */

const SNAPSHOT_PATH = process.env.LOOP_SNAPSHOT_PATH ?? "/work/ops/docs/state/loop-snapshot.json";
const BASELINE_PATH = process.env.CLOSURES_BASELINE_PATH ?? "/work/ops/docs/state/closures-baseline.json";
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");
const GENERATOR = join(REPO_ROOT, "scripts", "gen-loop-board.mjs");

const clone = (): LoopBoardRecord => JSON.parse(JSON.stringify(LOOP_BOARD)) as LoopBoardRecord;

const html = () => renderToStaticMarkup(createElement(LoopBoardPanel));

/** A minimal snapshot/baseline pair, so the generator guard can be exercised without /work/ops. */
function fixtures(dir: string) {
  const snapshotPath = join(dir, "loop-snapshot.json");
  const baselinePath = join(dir, "closures-baseline.json");
  writeFileSync(
    snapshotPath,
    JSON.stringify({
      at: "2026-12-01T00:00:00.000Z",
      rows: {
        "1": { state: "closed" },
        "2": { state: "closed" },
        "3": { state: "blocked" },
      },
    }),
  );
  writeFileSync(
    baselinePath,
    JSON.stringify({
      recordedAt: "2026-11-30T00:00:00.000Z",
      struck: 10,
      unwitnessed: 2,
    }),
  );
  return { snapshotPath, baselinePath };
}

function runGenerator(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [GENERATOR, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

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
    /**
     * The board is a dated measurement. The loop store re-takes the snapshot on every tick, so its `at` can be
     * newer than the board's date while the rows are unchanged; a measurement may lag its source but cannot
     * postdate it.
     */
    expect(
      Date.parse(LOOP_BOARD.closure.measuredAt),
      "the closure date cannot postdate the snapshot",
    ).toBeLessThanOrEqual(Date.parse(snapshot.at));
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
    expect(
      Date.parse(LOOP_BOARD.witnessFloor.measuredAt),
      "the floor's date cannot postdate the baseline's `recordedAt`",
    ).toBeLessThanOrEqual(Date.parse(baseline.recordedAt));
    expect(LOOP_BOARD.witnessFloor.witnessed).toBe(baseline.struck - baseline.unwitnessed);
  });
});

describe("the generator's check refuses a stale artefact and skips without /work/ops", () => {
  it("exits 1 when the committed artefact does not re-derive from its sources", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-stale-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      // A structurally valid record whose closure figure does not match a fresh count of the snapshot.
      const stale = {
        schema: LOOP_BOARD_SCHEMA,
        generatedFrom: {
          closure: { path: "loop-snapshot.json", at: "2026-12-01T00:00:00.000Z" },
          witnessFloor: { path: "closures-baseline.json", recordedAt: "2026-11-30T00:00:00.000Z" },
        },
        closure: { closed: 1, total: 3, measuredAt: "2026-12-01T00:00:00.000Z" },
        witnessFloor: {
          struck: 10,
          unwitnessed: 2,
          witnessed: 8,
          measuredAt: "2026-11-30T00:00:00.000Z",
          basis: null,
        },
      };
      writeFileSync(out, `${JSON.stringify(stale, null, 2)}\n`);
      const result = runGenerator(["--check"], {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      });
      expect(result.status, result.stderr).toBe(1);
      expect(result.stderr).toContain("does not re-derive");
      // The drift names the figure, not just the file: a regenerated date must not hide a hand-edited count.
      expect(result.stderr).toContain("closure.closed: committed 1, source 2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 with a printed skip when the store sources are absent (CI does not mount /work/ops)", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-skip-"));
    try {
      const result = runGenerator(["--check"], {
        LOOP_SNAPSHOT_PATH: join(dir, "absent-snapshot.json"),
        CLOSURES_BASELINE_PATH: join(dir, "absent-baseline.json"),
        LOOP_BOARD_OUT: join(dir, "absent-output.json"),
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("skipped");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 when the artefact is missing a figure's measurement date", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-nodate-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      const env = {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      };
      expect(runGenerator([], env).status).toBe(0);
      const dated = JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown> & {
        closure: Record<string, unknown>;
      };
      delete dated.closure.measuredAt;
      writeFileSync(out, `${JSON.stringify(dated, null, 2)}\n`);
      const checked = runGenerator(["--check"], env);
      expect(checked.status, checked.stderr).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("treats a re-measured store (same rows, newer `at`) as a dated board, not drift", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-remeasured-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      const env = {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      };
      expect(runGenerator([], env).status).toBe(0);
      // The loop store re-measures on every tick: a new `at`, the same rows. That is a clock tick, not a new count.
      const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as { at: string; rows: Record<string, unknown> };
      writeFileSync(snapshotPath, JSON.stringify({ ...snapshot, at: "2026-12-01T01:00:00.000Z" }));
      const checked = runGenerator(["--check"], env);
      expect(checked.status, checked.stderr).toBe(0);
      expect(checked.stdout, checked.stderr).toContain("re-measured");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a board whose figure date was edited away from the source it names", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-dateedit-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      const env = {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      };
      expect(runGenerator([], env).status).toBe(0);
      const record = JSON.parse(readFileSync(out, "utf8")) as { closure: { measuredAt: string } };
      // A date typed over the rendered figure, with the `generatedFrom` record left behind, is the hand edit.
      record.closure.measuredAt = "2026-11-01T00:00:00.000Z";
      writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
      const checked = runGenerator(["--check"], env);
      expect(checked.status, checked.stderr).toBe(1);
      expect(checked.stderr).toContain("disagrees with the snapshot it claims to come from");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a board whose measurement date postdates its source", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-futuredate-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      const env = {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      };
      expect(runGenerator([], env).status).toBe(0);
      const record = JSON.parse(readFileSync(out, "utf8")) as {
        closure: { measuredAt: string };
        generatedFrom: { closure: { at: string } };
      };
      record.closure.measuredAt = "2026-12-02T00:00:00.000Z";
      record.generatedFrom.closure.at = "2026-12-02T00:00:00.000Z";
      writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
      const checked = runGenerator(["--check"], env);
      expect(checked.status, checked.stderr).toBe(1);
      expect(checked.stderr).toContain("cannot postdate");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 when the committed artefact is fresh", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-board-fresh-"));
    try {
      const { snapshotPath, baselinePath } = fixtures(dir);
      const out = join(dir, "loop-board.generated.json");
      const env = {
        LOOP_SNAPSHOT_PATH: snapshotPath,
        CLOSURES_BASELINE_PATH: baselinePath,
        LOOP_BOARD_OUT: out,
      };
      const generated = runGenerator([], env);
      expect(generated.status, generated.stderr).toBe(0);
      const checked = runGenerator(["--check"], env);
      expect(checked.status, checked.stderr).toBe(0);
      expect(checked.stdout).toContain("ok —");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

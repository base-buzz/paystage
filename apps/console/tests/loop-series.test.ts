import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LoopSeriesPanel } from "@/components/LoopSeriesPanel";
import {
  LOOP_SERIES,
  LOOP_SERIES_SCHEMA,
  NOT_A_TARGET_SENTENCE,
  assertLoopSeries,
  assertWeek,
  doublingSentence,
  latestHeadline,
  mergeSentence,
  queueSentence,
  reliabilitySentence,
  throughputSentence,
  type LoopSeriesRecord,
  type LoopWeek,
} from "@/lib/loop-series";

/**
 * #1202: reliability and throughput are separate claims.
 *
 * These guards pin the row's done-when:
 *  - a weekly record carries days-with-a-closure beside closures/day and the open/available queue;
 *  - the merge count sits beside the closure count, and before the loop store measured merges it is
 *    `not measured`, never zero;
 *  - the series states whether throughput doubled and by how much, and says it is not a target;
 *  - the check exits 1 when a week has no entry.
 */

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");
const SERIES_DIR = join(REPO_ROOT, "apps/console/src/lib");
const CHECK_SCRIPT = join(REPO_ROOT, "scripts/check-loop-series.mjs");

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const html = () => renderToStaticMarkup(createElement(LoopSeriesPanel));

describe("the read model keeps reliability and throughput distinct", () => {
  it("derives the committed series from the weekly records, not typed copy", () => {
    expect(LOOP_SERIES.schema).toBe(LOOP_SERIES_SCHEMA);
    const [first, second] = LOOP_SERIES.weeks;
    expect(first.reliability.daysWithClosure).toBe(6);
    expect(first.throughput.closuresPerDay).toBe(17.29);
    expect(first.queue).toMatchObject({ openRows: 114, availableRows: 60 });
    expect(first.merges).toBeNull();
    expect(second.reliability.daysWithClosure).toBe(6);
    expect(second.window.observedDays).toBe(6);
    expect(second.throughput.closuresPerDay).toBe(29);
    expect(second.merges).toBe(172);
    expect(second.queue).toMatchObject({ openRows: 281, availableRows: 222 });
  });

  it("states whether throughput doubled and by how much", () => {
    const latest = LOOP_SERIES.latest;
    expect(latest.comparison.doubled).toBe(false);
    expect(latest.comparison.ratio).toBe(1.677);
    expect(latest.comparison.changePct).toBe(67.7);
    expect(doublingSentence(latest)).toContain("throughput did not double");
    expect(doublingSentence(latest)).toContain("1.68×");
    expect(doublingSentence(latest)).toContain("+67.7%");
    expect(latestHeadline(LOOP_SERIES)).toContain("6 of 6 days with a closure");
    expect(latestHeadline(LOOP_SERIES)).toContain("29.00 closures/day");
    expect(latestHeadline(LOOP_SERIES)).toContain("throughput did not double");
  });

  it("renders an unmeasured merge count as not measured, never zero", () => {
    const [first, second] = LOOP_SERIES.weeks;
    expect(mergeSentence(first)).toContain("merges not measured");
    expect(mergeSentence(first)).not.toContain("0 merged");
    expect(mergeSentence(second)).toContain("172 merged of 174 closed");
    expect(mergeSentence(second)).toContain("176 lanes pushed");
    expect(queueSentence(first)).toBe("114 open · 60 available at 2026-12-08");
    expect(reliabilitySentence(first)).toBe("6 of 7 days with a closure (85.7%)");
    expect(throughputSentence(second)).toBe("29.00 closures/day");
  });

  it("refuses a weekly record missing either claim or the queue", () => {
    const base = clone(LOOP_SERIES.weeks[1]);
    expect(() => assertWeek(base)).not.toThrow();
    for (const mutate of [
      (week: LoopWeek) => delete (week.reliability as Partial<LoopWeek["reliability"]>).daysWithClosure,
      (week: LoopWeek) => delete (week.throughput as Partial<LoopWeek["throughput"]>).closuresPerDay,
      (week: LoopWeek) => delete (week.queue as Partial<LoopWeek["queue"]>).availableRows,
      (week: LoopWeek) => delete (week as Partial<LoopWeek>).merges,
      (week: LoopWeek) => {
        week.comparison = { ...week.comparison, statement: "" };
      },
    ]) {
      const broken = clone(base);
      mutate(broken);
      expect(() => assertWeek(broken)).toThrow();
    }
  });

  it("refuses a series without the not-a-target sentence", () => {
    const broken = clone(LOOP_SERIES) as LoopSeriesRecord;
    broken.notATarget = "";
    expect(() => assertLoopSeries(broken)).toThrow(/target/i);
  });
});

describe("the panel prints the complete record", () => {
  it("shows both metrics, the queue, the merge count and the doubling statement", () => {
    const rendered = html();
    for (const needle of [
      "Days with a closure (reliability)",
      "Closures/day (throughput)",
      "Open rows",
      "Available rows",
      "Merges",
      "Did throughput double?",
      "172 of 174 closed",
      "176 lanes pushed",
      "not measured",
      "114 open on 2026-12-08",
      "281 open on 2026-12-14",
      "starts 2026-12-09",
      "6/7 days so far",
      "throughput did not double so far — 1.68× the prior week (+67.7%)",
      "not measured",
    ]) {
      expect(rendered, `panel is missing ${needle}`).toContain(needle);
    }
  });

  it("says the series reports rather than sets a target", () => {
    expect(html()).toContain(NOT_A_TARGET_SENTENCE);
    expect(LOOP_SERIES.notATarget).toBe(NOT_A_TARGET_SENTENCE);
    expect(html()).toMatch(/does not set a doubling target/i);
  });

  it("dates the measurement and names the checks that guard it", () => {
    expect(html()).toContain(`measured through ${LOOP_SERIES.measuredThrough}`);
    expect(html()).toContain("scripts/check-loop-series.mjs");
    expect(html()).toContain("fails when a week has no entry");
  });
});

describe("the check fails when a week has no entry", () => {
  it("exits 1 on a series whose second week is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "loop-series-check-"));
    try {
      for (const name of ["loop-series.generated.jsonl", "loop-series.generated.json", "loop-series.ts"]) {
        cpSync(join(SERIES_DIR, name), join(dir, name));
      }
      const record = JSON.parse(readFileSync(join(dir, "loop-series.generated.json"), "utf8")) as LoopSeriesRecord;
      record.weeks = [record.weeks[0]];
      record.measuredThrough = "2026-12-08";
      record.latest = record.weeks[0];
      writeFileSync(join(dir, "loop-series.generated.json"), `${JSON.stringify(record, null, 2)}\n`);
      writeFileSync(join(dir, "loop-series.generated.jsonl"), `${JSON.stringify(record.weeks[0])}\n`);
      const result = spawnSync(process.execPath, [CHECK_SCRIPT, "--series", dir, "--as-of", "2026-12-14"], {
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(1);
      expect(result.stderr).toContain("2026-12-09..2026-12-15 has no entry");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 on the committed series", () => {
    const result = spawnSync(process.execPath, [CHECK_SCRIPT], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("throughput did not double");
  });
});

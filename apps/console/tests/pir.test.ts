import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  extractDoneWhen,
  normalise,
  parsePirFromBlock,
  splitBacklogRows,
  validatePir,
  type PirRecord,
} from "@/lib/pir";
import { toBacklogRow } from "@/lib/backlog-rows";

/**
 * #936: the PIR's parser exists twice — the page's TypeScript copy and the closure/check copy in
 * `scripts/lib/pir.mjs`. Two readers of one format are how a record the checker accepts becomes a record the
 * page cannot read, so this file is the conformance test: every fixture runs through both and the results must
 * be identical.
 */
const requireFromTest = createRequire(import.meta.url);
const scriptPir = requireFromTest("../../../scripts/lib/pir.mjs") as {
  normalise: (text: unknown) => string;
  extractDoneWhen: (block: string) => string | null;
  parsePirFromBlock: (block: string) => { pir: PirRecord | null; error: string | null; line: number | null; found: boolean };
  validatePir: (pir: PirRecord | null, options: { doneWhen?: string | null; rowIds?: Set<number> | null; baseDirs?: string[] }) => string[];
  splitBacklogRows: (text: string) => Array<{
    id: number;
    title: string;
    struck: boolean;
    body: string;
    doneWhen: string | null;
    pir: PirRecord | null;
    pirError: string | null;
  }>;
};

const DONE_WHEN = "the closure path requires a PIR record — the done-when re-read, the evidence linked, and a pass/fail verdict";

const PASS: PirRecord = {
  done_when: DONE_WHEN,
  evidence: ["scripts/lib/pir.mjs", "https://example.com/run/123", "#936", "abc1234"],
  verdict: "pass",
  reviewed_at: "2026-12-14T08:00:00.000Z",
  reviewer: "session-test",
};

function block(pir: PirRecord | null, { extra = "" } = {}): string {
  return [
    "936. Make closure pass a PIR",
    `    - done when: ${DONE_WHEN}`,
    ...(pir ? [`    - PIR: ${JSON.stringify(pir)}`] : []),
    ...(extra ? [extra] : []),
    "    · gate: loop",
  ].join("\n");
}

function both(blockText: string) {
  const ts = parsePirFromBlock(blockText);
  const mjs = scriptPir.parsePirFromBlock(blockText);
  expect(ts).toEqual(mjs);
  return ts;
}

describe("the PIR parser", () => {
  it("reads a pass record and keeps every evidence item", () => {
    const parsed = both(block(PASS));
    expect(parsed.error).toBeNull();
    expect(parsed.pir?.verdict).toBe("pass");
    expect(parsed.pir?.evidence).toEqual(PASS.evidence);
  });

  it("reports a missing PIR without inventing one", () => {
    const parsed = both(block(null));
    expect(parsed).toEqual({ pir: null, error: null, line: null, found: false });
  });

  it("rejects malformed JSON instead of silently dropping the record", () => {
    const parsed = both(block(null, { extra: '    - PIR: {"verdict":}' }));
    expect(parsed.pir).toBeNull();
    expect(parsed.error).toMatch(/not valid JSON/);
  });

  it("rejects two PIR records in one row", () => {
    const parsed = both(block(PASS, { extra: `    - PIR: ${JSON.stringify({ ...PASS, verdict: "fail", remedial: "x" })}` }));
    expect(parsed.pir).toBeNull();
    expect(parsed.error).toMatch(/duplicate PIR/);
  });

  it("reads a done-when that wraps across lines", () => {
    const wrapped = ["936. Title", "    - done when: first clause", "      second clause", "    · gate: none"].join("\n");
    expect(extractDoneWhen(wrapped)).toBe("first clause second clause");
    expect(scriptPir.extractDoneWhen(wrapped)).toBe(extractDoneWhen(wrapped));
  });
});

describe("the PIR rules", () => {
  it("accepts a complete pass record", () => {
    expect(validatePir(PASS, { doneWhen: DONE_WHEN, rowIds: new Set([936]) })).toEqual([]);
    expect(scriptPir.validatePir(PASS, { doneWhen: DONE_WHEN, rowIds: new Set([936]) })).toEqual([]);
  });

  it("fails when the done-when was not re-read", () => {
    const stale = { ...PASS, done_when: "something the row used to say" };
    const ts = validatePir(stale, { doneWhen: DONE_WHEN });
    const mjs = scriptPir.validatePir(stale, { doneWhen: DONE_WHEN });
    expect(ts.join(" ")).toMatch(/does not match/);
    expect(mjs).toEqual(ts);
  });

  it("fails a verdict that is not pass or fail", () => {
    const bad = { ...PASS, verdict: "maybe" as PirRecord["verdict"] };
    expect(validatePir(bad, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/verdict must be/);
    expect(scriptPir.validatePir(bad, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/verdict must be/);
  });

  it("requires a remedial on a fail verdict", () => {
    const failed = { ...PASS, verdict: "fail" as const };
    expect(validatePir(failed, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/remedial/);
    expect(scriptPir.validatePir(failed, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/remedial/);
  });

  it("accepts a fail verdict with the remedial stated", () => {
    const failed = { ...PASS, verdict: "fail" as const, remedial: "re-run the lane against current main" };
    expect(validatePir(failed, { doneWhen: DONE_WHEN })).toEqual([]);
    expect(scriptPir.validatePir(failed, { doneWhen: DONE_WHEN })).toEqual([]);
  });

  it("rejects an evidence list that is empty or malformed", () => {
    expect(validatePir({ ...PASS, evidence: [] }, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/non-empty array/);
    expect(validatePir({ ...PASS, evidence: [""] }, { doneWhen: DONE_WHEN }).join(" ")).toMatch(/non-empty string/);
    // The page cannot resolve a repository path; the check can, and that is the split this asserts.
    expect(scriptPir.validatePir({ ...PASS, evidence: ["not-a-url"] }, { doneWhen: DONE_WHEN, baseDirs: [process.cwd()] }).join(" ")).toMatch(/does not resolve/);
    expect(validatePir({ ...PASS, evidence: ["not-a-url"] }, { doneWhen: DONE_WHEN })).toEqual([]);
  });

  it("rejects a #row reference that is not in the backlog", () => {
    const ref = { ...PASS, evidence: ["#999"] };
    expect(validatePir(ref, { doneWhen: DONE_WHEN, rowIds: new Set([936]) }).join(" ")).toMatch(/not in the backlog/);
    expect(scriptPir.validatePir(ref, { doneWhen: DONE_WHEN, rowIds: new Set([936]) }).join(" ")).toMatch(/not in the backlog/);
  });
});

describe("the row splitter", () => {
  const text = [
    "1. An open row",
    "    - done when: it does the thing",
    "",
    "2. ~~A closed row~~",
    "    - done when: it did the thing",
    `    - PIR: ${JSON.stringify({ ...PASS, done_when: "it did the thing" })}`,
    "",
    "3. Another closed row",
    "    - done when: it did the other thing",
    "    - PIR: {not json}",
    "",
  ].join("\n");

  it("agrees with the script copy on every row", () => {
    const ts = splitBacklogRows(text).map(({ id, struck, doneWhen, pir, pirError }) => ({ id, struck, doneWhen, pir, pirError }));
    const mjs = scriptPir.splitBacklogRows(text).map(({ id, struck, doneWhen, pir, pirError }) => ({ id, struck, doneWhen, pir, pirError }));
    expect(ts).toEqual(mjs);
    expect(ts[1].struck).toBe(true);
    expect(ts[2].pirError).toMatch(/not valid JSON/);
  });

  it("normalises whitespace the same way in both copies", () => {
    expect(normalise("  a \n b  ")).toBe("a b");
    expect(scriptPir.normalise("  a \n b  ")).toBe("a b");
  });
});

describe("the page's row mapping", () => {
  it("carries a valid pass PIR onto the row the table renders", () => {
    const row = toBacklogRow({ id: 936, title: "PIR", status: "done", gate: null, raw: block(PASS), body: null });
    expect(row.done).toBe(true);
    expect(row.pir?.verdict).toBe("pass");
    expect(row.pirProblems).toEqual([]);
  });

  it("carries the missing state for a row outside the grandfather baseline", () => {
    const recent = toBacklogRow({ id: 1203, title: "No PIR", status: "done", gate: null, raw: block(null), body: null });
    expect(recent.pir).toBeNull();
    expect(recent.pirProblems).toEqual([]);
    expect(recent.preRule).toBe(false);
  });

  it("labels a baseline row pre-rule, from the check's set and not the first date in the block", () => {
    const dated = [
      "936. Make closure pass a PIR",
      "    - operator, 2026-12-07 (21:30 NZ): get confidence that the backlog items are going through a PIR",
      `    - done when: ${DONE_WHEN}`,
      "    · gate: loop",
    ].join("\n");
    // #936's own block starts with its 2026-12-07 source date. Closing it today must not read as pre-rule and
    // hide the missing review; the baseline set, not the date, decides.
    const today = toBacklogRow({ id: 936, title: "PIR", status: "done", gate: null, raw: dated, body: null });
    expect(today.preRule).toBe(false);
    const old = toBacklogRow({ id: 939, title: "PIR", status: "done", gate: null, raw: dated, body: null });
    expect(old.preRule).toBe(true);
  });

  it("carries an unreadable PIR as a problem rather than dropping it", () => {
    const row = toBacklogRow({ id: 938, title: "Bad PIR", status: "done", gate: null, raw: block(null, { extra: "    - PIR: {oops}" }), body: null });
    expect(row.pir).toBeNull();
    expect(row.pirProblems[0]).toMatch(/not valid JSON/);
  });
});

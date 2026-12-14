import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BacklogTable, type BacklogRow } from "@/components/backlog-table";

/**
 * #936: the page renders each closed row's PIR beside it. The table starts on the open filter, so this renders
 * the done state directly — the same component the page uses, with the same rows the reader sees after clicking
 * "done". A closed row with no readable PIR is rendered as that state, not omitted.
 */
const DONE = "the closure path requires a PIR record — the done-when re-read, the evidence linked, and a pass/fail verdict";

function row(overrides: Partial<BacklogRow> & { n: number }): BacklogRow {
  return {
    title: `Row ${overrides.n}`,
    done: true,
    size: "M",
    gate: null,
    summary: null,
    closedAt: "2026-12-14",
    priority: null,
    pir: null,
    pirProblems: [],
    preRule: false,
    ...overrides,
  };
}

const pass: BacklogRow = row({
  n: 936,
  title: "Make closure pass a PIR",
  pir: {
    done_when: DONE,
    evidence: ["scripts/lib/pir.mjs", "https://example.com/run/936"],
    verdict: "pass",
    reviewed_at: "2026-12-14T08:00:00.000Z",
    reviewer: "session-test",
  },
});
const fail: BacklogRow = row({
  n: 937,
  pir: {
    done_when: DONE,
    evidence: ["#936"],
    verdict: "fail",
    reviewed_at: "2026-12-14T08:10:00.000Z",
    reviewer: "session-test",
    remedial: "run the check against current main",
  },
});
// 938 is in the check's grandfather baseline, yet an unreadable PIR is still a finding: `invalid` wins.
const invalid: BacklogRow = row({ n: 938, pirProblems: ["PIR is not valid JSON"], preRule: true });
// 1203 is not in the baseline, so a missing PIR is the red "no PIR", not "pre-rule".
const missing: BacklogRow = row({ n: 1203 });
// 940 is in the baseline: the check grandfathers it, so the page says so instead of a red "no PIR".
const preRule: BacklogRow = row({ n: 940, closedAt: "2026-12-01", preRule: true });

describe("the backlog page's PIR column", () => {
  const html = renderToStaticMarkup(React.createElement(BacklogTable, { rows: [pass, fail, invalid, missing, preRule], initialState: "done" }));

  it("shows a pass verdict, its reviewer and its evidence", () => {
    expect(html).toContain("PIR");
    expect(html).toContain("pass");
    expect(html).toContain("session-test");
    expect(html).toContain("2 evidence");
    expect(html).toContain("https://example.com/run/936");
  });

  it("shows a fail verdict and the remedial that goes back to the queue", () => {
    expect(html).toContain("fail");
    expect(html).toContain("remedial: run the check against current main");
  });

  it("shows an invalid PIR as invalid, and a recent missing one as no PIR", () => {
    expect(html).toContain("invalid");
    expect(html).toContain("no PIR");
  });

  it("labels a row closed before the rule as pre-rule rather than a red missing state", () => {
    expect(html).toContain("pre-rule");
  });
});

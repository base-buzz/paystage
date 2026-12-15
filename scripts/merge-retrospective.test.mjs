import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_WINDOW_DAYS,
  GUARD,
  MAX_PROPOSALS,
  MIN_PROPOSAL_COUNT,
  PROCESS_NAMES,
  buildReport,
  classifyEvent,
  countCauses,
  filterWindow,
  formatReport,
  isCriteriaPath,
  parseEvents,
  proposeRows,
  suggestionFor,
  validateProposal,
  validateProposals,
} from "./lib/retrospective.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = join(ROOT, "scripts/fixtures/merge-retrospective");
const MERGE_FIXTURE = join(FIXTURES, "merge-queue-events.jsonl");
const NOW = "2026-12-15T03:00:00.000Z";

const readFixture = (name) => parseEvents(readFileSync(join(FIXTURES, name), "utf8"));
const mergeEvents = readFixture("merge-queue-events.jsonl").events;

test("the weekly window defaults to seven days and excludes older events", () => {
  assert.equal(DEFAULT_WINDOW_DAYS, 7);
  const window = filterWindow(mergeEvents, { now: NOW });
  assert.equal(window.days, 7);
  assert.equal(window.since, "2026-12-08T03:00:00.000Z");
  assert.equal(window.events.length, 9, "the 2026-12-01 event is outside the week");
  assert.ok(window.events.every((event) => Date.parse(event.at) >= Date.parse(window.since)));
});

test("merge events are classified into cause counts, not anecdotes", () => {
  const report = buildReport({ process: "merge", events: mergeEvents, now: NOW });
  const counts = Object.fromEntries(report.cause_counts.map((entry) => [entry.cause, entry.count]));
  assert.equal(counts["rebase-conflict"], 4);
  assert.equal(counts["conflict-file:docs/backlog.md"], 3);
  assert.equal(counts["conflict-file:packages/policy/src/value.ts"], 1);
  assert.equal(counts["suite-failed"], 3, "the older suite failure is outside the weekly window");
  assert.equal(counts["killed-after-two-conflicts"], 1);
  assert.equal(counts["push-failed"], 1);
  assert.equal(counts["stale-base"], 1);
  assert.equal(counts["conflict-file:scripts/ci-local.mjs"], 1);
  assert.equal(report.summary.popped, 9);
  assert.equal(report.summary.merged, 1);
  assert.equal(report.summary.refused, 7);
  assert.equal(report.summary.killed, 1);
  for (const entry of report.cause_counts) assert.equal(typeof entry.count, "number");
});

test("a single occurrence is counted but never becomes a row", () => {
  const report = buildReport({ process: "merge", events: mergeEvents, now: NOW });
  const proposedCauses = report.proposals.map((proposal) => proposal.cause);
  assert.ok(!proposedCauses.includes("conflict-file:packages/policy/src/value.ts"));
  assert.ok(!proposedCauses.includes("push-failed"));
  assert.ok(report.cause_counts.some((entry) => entry.cause === "push-failed" && entry.count === 1));
});

test("at most two rows are proposed and every row carries the count that justified it", () => {
  const report = buildReport({ process: "merge", events: mergeEvents, now: NOW });
  assert.ok(report.proposals.length >= 1 && report.proposals.length <= MAX_PROPOSALS);
  assert.equal(MAX_PROPOSALS, 2);
  for (const proposal of report.proposals) {
    assert.ok(Number.isInteger(proposal.count));
    assert.ok(proposal.count >= MIN_PROPOSAL_COUNT);
    assert.equal(proposal.count_text, `count: ${proposal.count}`);
    assert.match(proposal.body, new RegExp(`Count: ${proposal.count} of ${report.window.events_in_window}`));
    assert.deepEqual(proposal.owners, ["CoS", "operator"]);
    assert.equal(proposal.kind, "row");
    assert.equal(proposal.scope, "inputs");
    assert.equal(proposal.touches_criteria, false);
    const counted = report.cause_counts.find((entry) => entry.cause === proposal.cause);
    assert.equal(counted.count, proposal.count, "the proposal's count matches the report's cause count");
  }
  assert.deepEqual(validateProposals(report.proposals), []);
});

test("the proposal cap and the repeat threshold are enforced in proposeRows", () => {
  const counts = [
    { cause: "a", count: 5 },
    { cause: "b", count: 4 },
    { cause: "c", count: 3 },
    { cause: "d", count: 1 },
  ];
  const rows = proposeRows("merge", counts, { totalEvents: 12 });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.cause), ["a", "b"]);
  assert.ok(rows.every((row) => row.count >= MIN_PROPOSAL_COUNT));
});

test("the recursion guard refuses a proposal that touches the criteria", () => {
  assert.equal(isCriteriaPath("scripts/ci-local.mjs"), true);
  assert.equal(isCriteriaPath("scripts/check-provenance-wording.mjs"), true);
  assert.equal(isCriteriaPath("scripts/merge-retrospective.test.mjs"), true);
  assert.equal(isCriteriaPath("packages/policy/test/value.test.ts"), true);
  assert.equal(isCriteriaPath(".github/workflows/ci.yml"), true);
  assert.equal(isCriteriaPath("docs/runbooks/merge-retrospective.md"), false);
  assert.equal(isCriteriaPath("docs/backlog.md"), false);

  const bad = {
    title: "Relax the acceptance suite",
    count: 3,
    count_text: "count: 3",
    kind: "row",
    scope: "inputs",
    touches_criteria: false,
    owners: ["CoS", "operator"],
    body: "Remove the failing suite check. Count: 3.",
    proposed_targets: ["scripts/ci-local.mjs"],
  };
  assert.ok(validateProposal(bad).some((problem) => /criteria path/.test(problem)));

  const worse = { ...bad, title: "Change", body: "Disable the acceptance suite test. Count: 3.", proposed_targets: ["lane assignment"] };
  assert.ok(validateProposal(worse).some((problem) => /criteria/.test(problem)));

  assert.ok(validateProposals(new Array(3).fill({ ...bad, proposed_targets: [] })).some((problem) => /exceed the cap/.test(problem)));
  assert.equal(GUARD.forbidden_criteria.includes("the acceptance suite"), true);
  assert.equal(GUARD.output, "a row, never a commit");
});

test("a conflict on an acceptance-suite file escalates to the owners instead of proposing a criteria change", () => {
  const report = buildReport({ process: "merge", events: mergeEvents, now: NOW });
  assert.ok(report.escalations.some((entry) => entry.cause === "conflict-file:scripts/ci-local.mjs"));
  for (const proposal of report.proposals) {
    for (const target of proposal.proposed_targets) assert.equal(isCriteriaPath(target), false);
    assert.ok(!isCriteriaPath(proposal.cause.replace(/^conflict-file:/, "")));
  }
});

test("the same shape serves all five processes", () => {
  assert.deepEqual(PROCESS_NAMES, ["merge", "probe-sweep", "research-loop", "listings-release", "row-closure"]);
  for (const processName of PROCESS_NAMES) {
    const file = processName === "merge" ? "merge-queue-events.jsonl" : `${processName}.jsonl`;
    const events = readFixture(file).events;
    const report = buildReport({ process: processName, events, now: NOW });
    assert.equal(report.process, processName);
    assert.ok(report.cause_counts.length > 0, `${processName} produced cause counts`);
    assert.ok(report.proposals.length <= MAX_PROPOSALS, `${processName} respects the two-row cap`);
    assert.ok(report.proposals.length >= 1, `${processName} proposes the repeating cause`);
    for (const proposal of report.proposals) {
      assert.ok(proposal.count >= MIN_PROPOSAL_COUNT);
      assert.match(proposal.title, /seen [0-9]+ time/);
      assert.equal(proposal.scope, "inputs");
    }
    assert.deepEqual(validateProposals(report.proposals), []);
    const text = formatReport(report);
    assert.match(text, /cause counts:/);
    assert.match(text, /recursion guard:/);
  }
});

test("each process classifies its own log fields", () => {
  assert.deepEqual(classifyEvent("probe-sweep", { shape: "GET-only", outcome: "null" }).map((c) => c.cause), ["null-shape:GET-only"]);
  assert.deepEqual(classifyEvent("research-loop", { row_filed: false }).map((c) => c.cause), ["subject-produced-no-row"]);
  assert.deepEqual(classifyEvent("research-loop", { startable: false }).map((c) => c.cause), ["row-not-startable"]);
  assert.deepEqual(classifyEvent("listings-release", { drift: "version-mismatch" }).map((c) => c.cause), ["drift:version-mismatch"]);
  assert.deepEqual(classifyEvent("row-closure", { instrument_exists: false }).map((c) => c.cause), ["closed-without-instrument"]);
  assert.deepEqual(classifyEvent("merge", { outcome: "lane_merged", reason: { why: "merged" } }), []);
  assert.deepEqual(classifyEvent("merge", { outcome: "lane_refused", reason: JSON.stringify({ why: "rebase-conflict", paths: ["a", "a"] }) }).map((c) => c.cause), ["rebase-conflict", "conflict-file:a"]);
});

test("parseEvents keeps malformed lines visible and accepts JSON arrays", () => {
  const parsed = parseEvents('{"at":"2026-12-10T00:00:00Z","cause":"x"}\nnot json\n\n{"at":"2026-12-10T01:00:00Z","cause":"x"}');
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.badLines.length, 1);
  assert.equal(parsed.badLines[0].line, 2);
  const array = parseEvents('[{"cause":"a"},{"cause":"a"}]');
  assert.equal(array.events.length, 2);
  assert.equal(countCauses("probe-sweep", array.events)[0].count, 2);
});

test("the CLI emits a cause-counted report and never mutates the repository", () => {
  const result = spawnSync(process.execPath, [
    "scripts/merge-retrospective.mjs",
    "--process", "merge",
    "--events", MERGE_FIXTURE,
    "--now", NOW,
    "--json",
  ], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.process, "merge");
  assert.deepEqual(report.guard.modified_files, []);
  assert.ok(report.cause_counts.some((entry) => entry.cause === "conflict-file:docs/backlog.md" && entry.count === 3));
  assert.ok(report.proposals.length <= 2);
  assert.deepEqual(validateProposals(report.proposals), []);

  const text = spawnSync(process.execPath, [
    "scripts/merge-retrospective.mjs",
    "--process", "merge",
    "--events", MERGE_FIXTURE,
    "--now", NOW,
  ], { cwd: ROOT, encoding: "utf8" });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /count 3 · conflict-file:docs\/backlog\.md/);
  assert.match(text.stdout, /proposed rows/);
  assert.match(text.stdout, /recursion guard: proposes inputs only/);
});

test("all five processes print a report from the CLI", () => {
  for (const processName of PROCESS_NAMES) {
    const file = processName === "merge" ? MERGE_FIXTURE : join(FIXTURES, `${processName}.jsonl`);
    const result = spawnSync(process.execPath, [
      "scripts/merge-retrospective.mjs",
      "--process", processName,
      "--events", file,
      "--now", NOW,
      "--json",
    ], { cwd: ROOT, encoding: "utf8" });
    assert.equal(result.status, 0, `${processName}: ${result.stderr}`);
    const report = JSON.parse(result.stdout);
    assert.equal(report.process, processName);
    assert.ok(report.proposals.length >= 1, `${processName} has a proposal from its fixture`);
    assert.ok(report.proposals.every((proposal) => typeof proposal.count === "number" && proposal.count >= 2));
  }
});

test("a zero-event week is reported honestly and proposes nothing", () => {
  const result = spawnSync(process.execPath, [
    "scripts/merge-retrospective.mjs",
    "--events", join(ROOT, "scripts/fixtures/merge-retrospective/does-not-exist.jsonl"),
    "--now", NOW,
    "--json",
  ], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.window.events_in_window, 0);
  assert.deepEqual(report.cause_counts, []);
  assert.deepEqual(report.proposals, []);
  assert.equal(report.missing_logs.length, 1);
});

test("every suggestion is an input-side change, never a criteria change", () => {
  for (const processName of PROCESS_NAMES) {
    for (const cause of ["x", "conflict-file:scripts/ci-local.mjs", "conflict-file:docs/backlog.md"]) {
      const suggestion = suggestionFor(processName, cause);
      for (const target of suggestion.inputs) assert.equal(isCriteriaPath(target), false, `${processName}: ${target}`);
      assert.ok(suggestion.title && suggestion.body);
    }
  }
});
test("a loop.events export with created_at and a JSON-string reason is classified", () => {
  const events = [
    { created_at: "2026-12-10T01:00:00Z", kind: "tick", outcome: "lane_refused", reason: JSON.stringify({ why: "rebase-conflict", paths: ["docs/backlog.md"] }) },
    { created_at: "2026-12-10T02:00:00Z", kind: "tick", outcome: "lane_refused", reason: JSON.stringify({ why: "rebase-conflict", paths: ["docs/backlog.md"] }) },
    { created_at: "2026-12-10T03:00:00Z", kind: "tick", outcome: "lane_merged", reason: JSON.stringify({ why: "merged", paths: [] }) },
  ];
  const report = buildReport({ process: "merge", events, now: NOW });
  assert.equal(report.window.events_in_window, 3);
  const counts = Object.fromEntries(report.cause_counts.map((entry) => [entry.cause, entry.count]));
  assert.equal(counts["conflict-file:docs/backlog.md"], 2);
  const proposal = report.proposals.find((row) => row.cause === "conflict-file:docs/backlog.md");
  assert.ok(proposal, "the repeated conflict file earns a row");
  assert.equal(proposal.count, 2);
  assert.match(proposal.body, /Count: 2 of 3/);
});

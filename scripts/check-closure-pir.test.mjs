import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { auditRows, splitBacklogRows } from "./lib/pir.mjs";

const DONE = "the thing is true and the check proves it";
const pass = (doneWhen = DONE, extra = {}) => ({
  done_when: doneWhen,
  evidence: ["scripts/lib/pir.mjs"],
  verdict: "pass",
  reviewed_at: "2026-12-14T08:00:00.000Z",
  reviewer: "session-test",
  ...extra,
});

function block(id, { struck = false, doneWhen = DONE, pir = null } = {}) {
  return [
    `${id}. ${struck ? "~~" : ""}Row ${id}${struck ? "~~" : ""}`,
    `    - done when: ${doneWhen}`,
    ...(pir ? [`    - PIR: ${JSON.stringify(pir)}`] : []),
    "",
  ].join("\n");
}

function run(args, env = {}) {
  return spawnSync(process.execPath, ["scripts/check-closure-pir.mjs", ...args], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("a baseline grandfathers a missing PIR but never an invalid one", () => {
  const text = [
    block(1, { struck: true }), // grandfathered
    block(2, { struck: true, pir: pass() }), // proven
    block(3, { struck: true }), // new, missing
    block(4, { struck: true, pir: pass(DONE, { verdict: "fail", remedial: "run it again" }) }), // closed on a fail
    block(5, { struck: true, pir: pass("a different condition") }), // stale re-read
    block(6, { struck: true, pir: pass(DONE, { evidence: [] }) }), // no evidence
  ].join("\n");
  const rows = splitBacklogRows(text);
  const audit = auditRows(rows, { baseline: new Set(["1"]), baseDirs: [new URL("..", import.meta.url).pathname] });
  assert.equal(audit.closed, 6);
  assert.equal(audit.withPir, 4);
  assert.equal(audit.grandfathered, 1);
  assert.deepEqual(audit.findings.map((f) => f.id), [3, 4, 5, 6]);
  assert.match(audit.findings.find((f) => f.id === 4).detail, /remedial: run it again/);
});

test("the CLI is green on the baseline and red on a new unproven close", () => {
  const dir = mkdtempSync(join(tmpdir(), "closure-pir-"));
  const baseline = join(dir, "baseline.json");
  writeFileSync(baseline, JSON.stringify({ rows: ["1"] }));

  const clean = join(dir, "clean.md");
  writeFileSync(clean, [block(1, { struck: true }), block(2) ].join("\n"));
  const green = run(["--file", clean, "--baseline", baseline]);
  assert.equal(green.status, 0, green.stderr);
  assert.match(green.stdout, /1 closed · 0 with a PIR · 1 grandfathered/);

  const red = join(dir, "red.md");
  writeFileSync(red, [block(1, { struck: true }), block(9, { struck: true })].join("\n"));
  const fail = run(["--file", red, "--baseline", baseline]);
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /REOPEN #9/);
});

test("a missing source exits 2 rather than passing by default", () => {
  const result = run(["--file", "/definitely/not/a/backlog.md"], { SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no source/);
});

test("--reset-baseline lowers the floor and refuses to raise it", () => {
  const dir = mkdtempSync(join(tmpdir(), "closure-pir-"));
  const baseline = join(dir, "baseline.json");
  const file = join(dir, "backlog.md");
  writeFileSync(baseline, JSON.stringify({ rows: ["1", "2"] }));
  writeFileSync(file, block(1, { struck: true })); // #2 now has a PIR or is gone: the floor can fall to [1]
  const lowered = run(["--file", file, "--baseline", baseline, "--reset-baseline", "--reason", "the closure pass wrote the PIRs"]);
  assert.equal(lowered.status, 0, lowered.stderr);
  assert.deepEqual(JSON.parse(readFileSync(baseline, "utf8")).rows, ["1"]);

  writeFileSync(file, [block(1, { struck: true }), block(3, { struck: true })].join("\n"));
  const raised = run(["--file", file, "--baseline", baseline, "--reset-baseline", "--reason", "new row"]);
  assert.equal(raised.status, 1);
  assert.match(raised.stderr, /refusing to raise the baseline/);
  assert.deepEqual(JSON.parse(readFileSync(baseline, "utf8")).rows, ["1"], "a refused reset must not write");
});

test("--reset-baseline requires a reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "closure-pir-"));
  const file = join(dir, "backlog.md");
  writeFileSync(file, block(1, { struck: true }));
  const result = run(["--file", file, "--baseline", join(dir, "b.json"), "--reset-baseline"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /needs --reason/);
});

test("a closed row with a malformed PIR is a finding, not a grandfather", () => {
  const text = [
    "7. ~~A row~~",
    `    - done when: ${DONE}`,
    "    - PIR: {oops}",
  ].join("\n");
  const audit = auditRows(splitBacklogRows(text), { baseline: new Set(["7"]) });
  assert.equal(audit.findings.length, 1);
  assert.equal(audit.findings[0].kind, "invalid");
  assert.match(audit.findings[0].detail, /not valid JSON/);
});

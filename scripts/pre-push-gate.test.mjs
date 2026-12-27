/**
 * #2109: the pre-push gate separates deterministic checks from external-service checks.
 *
 * The failure this pins: on 2026-12-27 the paystage pre-push gate failed on `check-faucet-live.mjs`
 * (upstream RPC 502) and `check-discovery-surface.mjs` (a host deploy) for a commit that could not
 * have caused either; a manual rerun of the discovery check passed. The fixture proves both sides:
 *
 *   1. a transient external-service failure is retried, is recorded in the monitoring ledger, and
 *      CANNOT fail the gate — even when the external check stays down for every bounded attempt;
 *   2. a deterministic failure STILL BLOCKS the gate and is never retried;
 *   3. every check GitHub runs stays in the GitHub workflow (the gate split weakens none of them);
 *   4. `ci-local` is wired to the split, keeps the named live checks, and records the visible ledger.
 *
 *   node --test scripts/pre-push-gate.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  EXTERNAL_LEDGER_REL,
  EXTERNAL_SERVICE_CHECK_NAMES,
  externalServiceReason,
  formatExternalSummary,
  gateDecision,
  isExternalServiceCheck,
  partitionChecks,
  readExternalLedger,
  runExternalCheck,
  runPrePushGate,
} from "./lib/pre-push-gate.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = join(ROOT, "scripts", "fixtures", "pre-push-gate");
const fixture = (name) => join(FIXTURES, name);

/** The box's TMPDIR may be unwritable in a lane; fall back to an ignored temp dir under the worktree. */
function scratch(prefix) {
  try {
    return mkdtempSync(join(tmpdir(), prefix));
  } catch {
    return mkdtempSync(join(ROOT, "scripts", "fixtures", `.tmp-${prefix}`));
  }
}

const counterIn = (path) => ({ ...process.env, PREPUSH_FIXTURE_COUNTER: path });

test("external-service checks are classified apart from deterministic checks", () => {
  for (const check of [
    "check-faucet-live.mjs",
    "check-discovery-surface.mjs",
    "check-sanctions-live.mjs",
    "check-receipt-live.mjs",
    "check-mcp-live.mjs",
    "check-badges.mjs",
    "check-published-links.mjs",
    "check-private-published.mjs",
    "check-tarballs.mjs",
    "check-release-list.mjs",
    "check-agent-tool-parity.mjs --live",
    "bin/check-seller-index.mjs",
  ]) {
    assert.equal(isExternalServiceCheck(check), true, `${check} should be external`);
    assert.equal(typeof externalServiceReason(check), "string");
  }
  for (const check of [
    "check-claims.mjs",
    "check-version-parity.mjs",
    "check-copy.mjs",
    "check-agent-tool-parity.mjs",
    "check-agent-discovery.mjs",
    "bin/check-seller-index.mjs --no-probe",
    "bin/check-seller-index.mjs --probe fixture.json",
  ]) {
    assert.equal(isExternalServiceCheck(check), false, `${check} should be deterministic`);
  }
  assert.ok(EXTERNAL_SERVICE_CHECK_NAMES.includes("check-faucet-live.mjs"));
  assert.ok(EXTERNAL_SERVICE_CHECK_NAMES.includes("check-discovery-surface.mjs"));
  const split = partitionChecks([
    "check-claims.mjs",
    "check-faucet-live.mjs",
    "check-discovery-surface.mjs",
    "check-version-parity.mjs",
  ]);
  assert.deepEqual(split.deterministic, ["check-claims.mjs", "check-version-parity.mjs"]);
  assert.deepEqual(split.external, ["check-faucet-live.mjs", "check-discovery-surface.mjs"]);
});

test("fixture: a transient external failure is retried, monitored, and cannot fail the gate", async () => {
  const dir = scratch("pre-push-transient-");
  try {
    const counter = join(dir, "counter.txt");
    const ledger = join(dir, "external.jsonl");
    const logs = [];
    const result = await runPrePushGate({
      checks: [
        { label: "fixture deterministic pass", command: process.execPath, args: [fixture("pass.mjs")], env: process.env },
        {
          label: "fixture external transient",
          kind: "external-service",
          command: process.execPath,
          args: [fixture("transient-external.mjs")],
          env: counterIn(counter),
        },
      ],
      cwd: ROOT,
      ledgerPath: ledger,
      sha: "a".repeat(40),
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      externalAttempts: 3,
      externalDelayMs: 0,
      sleep: async () => {},
    });

    assert.equal(result.ok, true, "a transient external failure must not fail the gate");
    assert.deepEqual(result.deterministicFailures, []);
    const external = result.outcomes.find((outcome) => outcome.kind === "external-service");
    assert.equal(external.outcome, "retried-ok");
    assert.equal(external.attempts, 2, "the external check succeeded on its second attempt");
    assert.equal(readFileSync(counter, "utf8").trim(), "2");
    assert.ok(logs.some((line) => line.includes("retry  fixture external transient")));
    assert.ok(logs.some((line) => line.includes("recovered on attempt 2/3")));

    const records = readExternalLedger(ledger);
    assert.equal(records.length, 1);
    assert.equal(records[0].check, "fixture external transient");
    assert.equal(records[0].kind, "external-service");
    assert.equal(records[0].outcome, "retried-ok");
    assert.equal(records[0].attempts, 2);
    assert.equal(records[0].sha, "a".repeat(40));
    assert.equal(records[0].malformed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fixture: a persistent external outage is advisory after bounded retries and cannot fail the gate", async () => {
  const dir = scratch("pre-push-advisory-");
  try {
    const counter = join(dir, "counter.txt");
    const ledger = join(dir, "external.jsonl");
    const logs = [];
    const result = await runPrePushGate({
      checks: [
        { label: "fixture deterministic pass", command: process.execPath, args: [fixture("pass.mjs")], env: process.env },
        {
          label: "fixture external down",
          kind: "external-service",
          command: process.execPath,
          args: [fixture("always-external.mjs")],
          env: counterIn(counter),
        },
      ],
      cwd: ROOT,
      ledgerPath: ledger,
      sha: "b".repeat(40),
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      externalAttempts: 3,
      externalDelayMs: 0,
      sleep: async () => {},
    });

    assert.equal(result.ok, true, "an external outage must be advisory, not a gate failure");
    assert.deepEqual(result.externalAdvisories, ["fixture external down"]);
    const external = result.outcomes.find((outcome) => outcome.kind === "external-service");
    assert.equal(external.outcome, "advisory");
    assert.equal(external.advisory, true);
    assert.equal(external.ok, false);
    assert.equal(external.attempts, 3, "threaded through the bounded attempt count");
    assert.equal(readFileSync(counter, "utf8").trim(), "3", "the fixture ran exactly the bounded attempts");
    assert.ok(logs.some((line) => line.includes("advisory fixture external down")));

    const records = readExternalLedger(ledger);
    assert.equal(records.length, 1);
    assert.equal(records[0].outcome, "advisory");
    assert.equal(records[0].attempts, 3);
    assert.equal(records[0].exitCode, 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fixture: a deterministic failure still blocks the gate and is never retried", async () => {
  const dir = scratch("pre-push-deterministic-");
  try {
    const counter = join(dir, "counter.txt");
    const ledger = join(dir, "external.jsonl");
    const logs = [];
    const result = await runPrePushGate({
      checks: [
        {
          label: "fixture deterministic fail",
          command: process.execPath,
          args: [fixture("deterministic-fail.mjs")],
          env: counterIn(counter),
        },
        { label: "fixture external pass", kind: "external-service", command: process.execPath, args: [fixture("pass.mjs")], env: process.env },
      ],
      cwd: ROOT,
      ledgerPath: ledger,
      sha: "c".repeat(40),
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      externalAttempts: 3,
      externalDelayMs: 0,
      sleep: async () => {},
    });

    assert.equal(result.ok, false, "a deterministic failure must still block the gate");
    assert.deepEqual(result.deterministicFailures, ["fixture deterministic fail"]);
    const deterministic = result.outcomes.find((outcome) => outcome.kind === "deterministic");
    assert.equal(deterministic.attempts, 1, "deterministic checks are never retried");
    assert.equal(readFileSync(counter, "utf8").trim(), "1");
    assert.ok(logs.some((line) => line.includes("FAIL  fixture deterministic fail")));
    assert.ok(logs.some((line) => line.includes("BLOCKED by 1 deterministic check")));
    // Only the external check is written to the external monitoring ledger.
    assert.equal(readExternalLedger(ledger).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fixture: a deterministic check that would pass on retry is still blocked on its first failure", async () => {
  const dir = scratch("pre-push-no-retry-");
  try {
    const counter = join(dir, "counter.txt");
    const result = await runPrePushGate({
      checks: [
        {
          label: "transient script used as deterministic",
          command: process.execPath,
          args: [fixture("transient-external.mjs")],
          env: counterIn(counter),
        },
      ],
      cwd: ROOT,
      sha: "d".repeat(40),
      log: () => {},
      errorLog: () => {},
      externalAttempts: 3,
      externalDelayMs: 0,
      sleep: async () => {},
    });
    assert.equal(result.ok, false);
    assert.equal(result.outcomes[0].attempts, 1);
    assert.equal(readFileSync(counter, "utf8").trim(), "1", "the deterministic check ran once, not twice");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the external retry bound has a hard ceiling and the ledger records every bounded attempt", async () => {
  const dir = scratch("pre-push-bound-");
  try {
    const counter = join(dir, "counter.txt");
    const ledger = join(dir, "external.jsonl");
    const outcome = await runExternalCheck({
      label: "bounded fixture",
      command: process.execPath,
      args: [fixture("always-external.mjs")],
      cwd: ROOT,
      attempts: 99,
      delayMs: 0,
      ledgerPath: ledger,
      env: counterIn(counter),
      sleep: async () => {},
    });
    assert.equal(outcome.outcome, "advisory");
    assert.equal(outcome.attempts, 5, "attempts are capped at EXTERNAL_SERVICE_MAX_ATTEMPTS");
    assert.equal(readFileSync(counter, "utf8").trim(), "5");
    assert.equal(readExternalLedger(ledger).at(-1).attempts, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gateDecision blocks only deterministic failures and summarises external advisories", () => {
  const outcomes = [
    { label: "det-a", kind: "deterministic", ok: true, outcome: "ok" },
    { label: "ext-a", kind: "external-service", ok: false, outcome: "advisory" },
    { label: "ext-b", kind: "external-service", ok: true, outcome: "retried-ok" },
  ];
  const decision = gateDecision(outcomes);
  assert.equal(decision.ok, true);
  assert.deepEqual(decision.deterministicFailures, []);
  assert.deepEqual(decision.externalAdvisories, ["ext-a"]);
  assert.deepEqual(decision.externalRetried, ["ext-b"]);
  assert.deepEqual(decision.externalSummary, { total: 2, ok: 0, retriedOk: 1, advisory: 1 });
  assert.match(formatExternalSummary(outcomes, "docs/state/x.jsonl"), /1 recovered after retry, 1 advisory \(not gated\).*docs\/state\/x\.jsonl/);

  const blocked = gateDecision([
    { label: "det-b", kind: "deterministic", ok: false, outcome: "fail" },
    { label: "ext-a", kind: "external-service", ok: false, outcome: "advisory" },
  ]);
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.deterministicFailures, ["det-b"]);
});

test("ci-local is wired to the split and still runs the external checks", () => {
  const source = readFileSync(join(ROOT, "scripts", "ci-local.mjs"), "utf8");
  assert.match(source, /from "\.\/lib\/pre-push-gate\.mjs"/);
  assert.match(source, /isExternalServiceCheck\(/);
  assert.match(source, /runExternalCheck\(/);
  assert.match(source, /formatExternalSummary\(/);
  assert.ok(source.includes("EXTERNAL_LEDGER_REL"), "ci-local must use the shared external-ledger path");
  assert.match(readFileSync(join(ROOT, "scripts", "lib", "pre-push-gate.mjs"), "utf8"), /pre-push-external\.jsonl/);
  for (const check of [
    "check-faucet-live.mjs",
    "check-discovery-surface.mjs",
    "check-sanctions-live.mjs",
    "check-receipt-live.mjs",
    "check-mcp-live.mjs",
    "check-agent-tool-parity.mjs --live",
    "check-published-links.mjs",
    "check-private-published.mjs",
  ]) {
    assert.ok(source.includes(`"${check}"`), `ci-local must still run ${check}`);
  }
  assert.ok(source.includes("bin/check-seller-index.mjs"), "ci-local must still run the seller-index check");
});

test("no check GitHub runs was weakened: the workflow keeps its strict external-check steps", () => {
  const workflow = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  // #2098: the workflow runs these through the shared machine-readable list instead of listing
  // them inline. Resolve each entry through ci/checks.json and prove a ci.yml set that the workflow
  // invokes contains it with no advisory allowance, so moving the list could not weaken GitHub.
  const manifest = JSON.parse(readFileSync(join(ROOT, "ci", "checks.json"), "utf8"));
  const invokedSets = [...workflow.matchAll(/run-ci-checks\.mjs[^\n]*--workflow\s+ci\.yml[^\n]*--set\s+([^\s]+)/g)].flatMap((match) =>
    match[1].split(",").map((name) => name.trim()).filter(Boolean),
  );
  const sets = manifest.workflows?.["ci.yml"]?.sets ?? {};
  for (const entry of [
    "node scripts/check-copy.mjs --network",
    "node scripts/check-published-links.mjs",
    "node scripts/check-private-published.mjs",
    "node scripts/check-canary-badge.mjs",
    "node bin/check-seller-index.mjs",
  ]) {
    const check = manifest.checks.find((candidate) => candidate.run === entry);
    assert.ok(check, `GitHub workflow lost its strict step: ${entry}`);
    assert.notEqual(check.allowFailure, true, `GitHub step became advisory: ${entry}`);
    assert.notEqual(check.allowExit2, true, `GitHub step accepts exit 2: ${entry}`);
    const assigned = Object.entries(sets).some(
      ([setName, ids]) => invokedSets.includes(setName) && ids.includes(check.id),
    );
    assert.ok(assigned, `GitHub workflow no longer invokes a set containing its strict step: ${entry}`);
  }
  // The pre-push ledger is local monitoring, not a tracked file that dirties a clean tree.
  const gitignore = readFileSync(join(ROOT, ".gitignore"), "utf8");
  assert.ok(gitignore.includes(EXTERNAL_LEDGER_REL), ".gitignore must exclude the external check ledger");
});

/**
 * #2109 + #2113: the pre-push gate separates GitHub-required checks from live-only probes.
 *
 * The failure this pins:
 *   - #2109 made an RPC 502 (`check-faucet-live.mjs`) or a host deploy (`check-discovery-surface.mjs`)
 *     advisory so someone else's outage could not fail an unrelated commit;
 *   - its first cut also made checks that `ci.yml` requires advisory (`check-copy.mjs --network`,
 *     `check-published-links.mjs`, `check-private-published.mjs`, `bin/check-seller-index.mjs`), so
 *     the local gate could pass a commit GitHub push CI would reject.
 *
 * #2113 restores those checks to blocking and derives the required set from push-triggered
 * workflows. The fixtures prove:
 *
 *   1. a transient live-only failure is retried, recorded in the ledger, and cannot fail the gate;
 *   2. a persistent live-only outage is advisory after bounded retries;
 *   3. a GitHub-required check that fails STILL BLOCKS while a live-only probe in the same run does not;
 *   4. a deterministic failure blocks and is never retried;
 *   5. every check GitHub pushes require stays in the workflow and classifies as blocking locally;
 *   6. the rule is in the module the gate reads and no advisory candidate is GitHub-required.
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
  PRE_PUSH_GATE_RULE,
  externalServiceReason,
  formatExternalSummary,
  gateDecision,
  githubRequiredChecks,
  isExternalServiceCheck,
  isGithubRequiredCheck,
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

test("GitHub-required checks are deterministic; live-only probes stay advisory", () => {
  for (const check of [
    "check-claims.mjs",
    "check-version-parity.mjs",
    "check-workflows.mjs",
    "check-tarballs.mjs",
  ]) {
    assert.equal(isGithubRequiredCheck(check, { root: ROOT }), true, `${check} is required by a push-triggered workflow`);
    assert.equal(isExternalServiceCheck(check, { root: ROOT }), false, `${check} is GitHub-required and must block`);
  }
  for (const check of [
    "check-faucet-live.mjs",
    "check-discovery-surface.mjs",
    "check-sanctions-live.mjs",
    "check-receipt-live.mjs",
    "check-mcp-live.mjs",
    "check-badges.mjs",
    "check-release-list.mjs",
    "check-agent-tool-parity.mjs --live",
    "mcp-registry-playback.mjs",
    "mcp-handshake.mjs",
    "check-published-links.mjs",
    "check-private-published.mjs",
    "check-registry-namespace.mjs",
    "check-registry-remotes.mjs",
    "check-mcp-manifest-parity.mjs",
    "starter/check.mjs",
  ]) {
    assert.equal(isGithubRequiredCheck(check, { root: ROOT }), false, `${check} is not required by push CI`);
    assert.equal(isExternalServiceCheck(check, { root: ROOT }), true, `${check} should be live-only advisory`);
    assert.equal(typeof externalServiceReason(check, { root: ROOT }), "string");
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
    assert.equal(isExternalServiceCheck(check, { root: ROOT }), false, `${check} should be deterministic`);
  }
  assert.ok(EXTERNAL_SERVICE_CHECK_NAMES.includes("check-faucet-live.mjs"));
  assert.ok(EXTERNAL_SERVICE_CHECK_NAMES.includes("check-discovery-surface.mjs"));
  assert.ok(EXTERNAL_SERVICE_CHECK_NAMES.includes("check-published-links.mjs"));
  const split = partitionChecks([
    "check-claims.mjs",
    "check-faucet-live.mjs",
    "check-published-links.mjs",
    "check-version-parity.mjs",
  ], { root: ROOT });
  assert.deepEqual(split.deterministic, ["check-claims.mjs", "check-version-parity.mjs"]);
  assert.deepEqual(split.external, ["check-faucet-live.mjs", "check-published-links.mjs"]);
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

test("ci-local is wired to the split and live probes live in the scheduled monitor", () => {
  const source = readFileSync(join(ROOT, "scripts", "ci-local.mjs"), "utf8");
  assert.match(source, /from "\.\/lib\/pre-push-gate\.mjs"/);
  assert.match(source, /partitionChecks\(/);
  assert.match(source, /runExternalCheck\(/);
  assert.match(source, /formatExternalSummary\(/);
  assert.ok(source.includes("EXTERNAL_LEDGER_REL"), "ci-local must use the shared external-ledger path");
  assert.match(readFileSync(join(ROOT, "scripts", "lib", "pre-push-gate.mjs"), "utf8"), /pre-push-external\.jsonl/);
  for (const check of [
    "mcp-registry-playback.mjs",
    "starter/check.mjs",
    "check-published-links.mjs",
    "check-private-published.mjs",
    "check-registry-namespace.mjs",
    "check-registry-remotes.mjs",
    "mcp-handshake.mjs",
    "check-faucet-live.mjs",
    "check-discovery-surface.mjs",
    "check-sanctions-live.mjs",
    "check-receipt-live.mjs",
    "check-mcp-live.mjs",
  ]) {
    assert.equal(source.includes(`"${check}"`), false, `ci-local must not run the live-network check ${check} on a push`);
  }
  const workflow = readFileSync(join(ROOT, ".github", "workflows", "live-checks.yml"), "utf8");
  for (const command of [
    "node scripts/mcp-registry-playback.mjs",
    "node starter/check.mjs",
    "node scripts/check-published-links.mjs",
    "node scripts/check-private-published.mjs",
    "node scripts/check-registry-namespace.mjs --accept-retired",
    "node scripts/check-registry-remotes.mjs",
    "node scripts/mcp-handshake.mjs",
  ]) {
    assert.ok(workflow.includes(command), `the scheduled live monitor must run ${command}`);
  }
});

test("no live-network check remains in ci.yml; offline replacements run there", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "ci", "checks.json"), "utf8"));
  const sets = manifest.workflows?.["ci.yml"]?.sets ?? {};
  const ciIds = new Set(Object.values(sets).flat());
  for (const id of [
    "check-copy-network",
    "check-published-links",
    "check-private-published",
    "check-registry-namespace-accept-retired",
    "check-registry-remotes",
    "mcp-registry-playback",
    "starter-check",
    "mcp-handshake",
    "check-seller-index",
    "check-provenance",
    "check-mcp-manifest-parity",
  ]) {
    assert.equal(ciIds.has(id), false, `ci.yml must not run the live-network check ${id} on push`);
    const check = manifest.checks.find((candidate) => candidate.id === id);
    assert.ok(check, `manifest lost the check definition for ${id}`);
    assert.ok(typeof check.localOnlyReason === "string" && check.localOnlyReason.trim().length > 0, `${id} must carry a localOnlyReason`);
  }
  for (const id of ["mcp-registry-playback-offline", "starter-check-offline"]) {
    assert.ok(ciIds.has(id), `ci.yml must run the offline replacement ${id}`);
  }
  // The pre-push ledger is local monitoring, not a tracked file that dirties a clean tree.
  const gitignore = readFileSync(join(ROOT, ".gitignore"), "utf8");
  assert.ok(gitignore.includes(EXTERNAL_LEDGER_REL), ".gitignore must exclude the external check ledger");
});

test("fixture: a GitHub-required check still blocks while a live-only probe does not", async () => {
  const dir = scratch("pre-push-required-vs-live-");
  try {
    const requiredCounter = join(dir, "required-counter.txt");
    const liveCounter = join(dir, "live-counter.txt");
    const ledger = join(dir, "external.jsonl");
    const logs = [];
    const requiredName = "check-claims.mjs";
    const liveName = "check-faucet-live.mjs";
    assert.equal(isGithubRequiredCheck(requiredName, { root: ROOT }), true);
    assert.equal(isExternalServiceCheck(requiredName, { root: ROOT }), false);
    assert.equal(isGithubRequiredCheck(liveName, { root: ROOT }), false);
    assert.equal(isExternalServiceCheck(liveName, { root: ROOT }), true);

    const result = await runPrePushGate({
      checks: [
        {
          label: `GitHub-required ${requiredName}`,
          script: requiredName,
          command: process.execPath,
          args: [fixture("deterministic-fail.mjs")],
          env: counterIn(requiredCounter),
        },
        {
          label: `live-only ${liveName}`,
          script: liveName,
          command: process.execPath,
          args: [fixture("always-external.mjs")],
          env: counterIn(liveCounter),
        },
      ],
      cwd: ROOT,
      workflowRoot: ROOT,
      ledgerPath: ledger,
      sha: "e".repeat(40),
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      externalAttempts: 3,
      externalDelayMs: 0,
      sleep: async () => {},
    });

    assert.equal(result.ok, false, "a failing GitHub-required check must block the gate");
    assert.deepEqual(result.deterministicFailures, [`GitHub-required ${requiredName}`]);
    assert.deepEqual(result.externalAdvisories, [`live-only ${liveName}`]);
    const deterministic = result.outcomes.find((outcome) => outcome.kind === "deterministic");
    const live = result.outcomes.find((outcome) => outcome.kind === "external-service");
    assert.equal(deterministic.attempts, 1, "the GitHub-required check runs once and blocks");
    assert.equal(live.attempts, 3, "the live-only probe still uses its bounded retries");
    assert.equal(live.advisory, true);
    assert.equal(readFileSync(requiredCounter, "utf8").trim(), "1");
    assert.equal(readFileSync(liveCounter, "utf8").trim(), "3");
    const records = readExternalLedger(ledger);
    assert.equal(records.length, 1);
    assert.equal(records[0].check, `live-only ${liveName}`);
    assert.ok(logs.some((line) => line.includes("BLOCKED by 1 deterministic check")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the rule is written where the gate reads it and derived from push-triggered workflows", () => {
  const lib = readFileSync(join(ROOT, "scripts", "lib", "pre-push-gate.mjs"), "utf8");
  assert.ok(lib.includes("PRE_PUSH_GATE_RULE"));
  assert.match(PRE_PUSH_GATE_RULE, /GitHub push-triggered workflow requires MUST block/i);
  const required = githubRequiredChecks(ROOT);
  assert.ok(required.workflows.includes("ci.yml"));
  assert.ok(!required.workflows.includes("cadence.yml"), "schedule-only workflows are not push triggers");
  for (const script of [
    "check-claims.mjs",
    "check-workflows.mjs",
    "check-tarballs.mjs",
  ]) {
    assert.ok(required.checks.has(script), `${script} must be derived as GitHub-required from the workflows`);
  }
  for (const script of [
    "mcp-registry-playback.mjs",
    "mcp-handshake.mjs",
    "check-published-links.mjs",
    "check-private-published.mjs",
    "starter/check.mjs",
  ]) {
    assert.equal(required.checks.has(script), false, `${script} must not be GitHub-required after moving to scheduled live checks`);
  }
  for (const name of EXTERNAL_SERVICE_CHECK_NAMES) {
    assert.equal(isGithubRequiredCheck(name, { root: ROOT }), false, `${name} is advisory but required by push CI`);
  }
  const requiredSplit = partitionChecks([...required.checks.keys()], { root: ROOT });
  assert.deepEqual(requiredSplit.external, [], "no script run by a push-triggered workflow may classify as advisory");
});

/**
 * #1201: the external-arrival tripwire has to do four things before it can be trusted:
 *
 *   1. report `no external signal yet` only when all six surfaces answered (green);
 *   2. never turn a missing instrument into a zero — it is `not measured`, with a null count;
 *   3. exclude our own provenance labels by construction and say so;
 *   4. pick the earliest hit, name its surface/evidence row/time, and open an incident row
 *      naming which lane to aim next (and not open a second one for the same hit).
 *
 * Fixtures only; the live network check itself is not a CI gate.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  OWN_PROVENANCE_LABELS,
  SURFACES,
  buildIncidentRow,
  evaluateExternalSignals,
  eventProvenance,
  formatReport,
  isOwnProvenance,
  selectBoardHits,
  selectFaucetDrips,
  selectIntel402Calls,
  selectMintRuns,
  selectPumpLaunches,
  selectVouchguardPasses,
  toIncidentApiRow,
} from "./lib/external-signal.mjs";

const SCRIPT = fileURLToPath(new URL("./check-external-signal.mjs", import.meta.url));
const OWN = ["0x9cf6c7eBa6546998AFA1c1d8a9B124193a7cbe1e"];
const STRANGER = "0x1111111111111111111111111111111111111111";

function emptyRows() {
  return Object.fromEntries(SURFACES.map((surface) => [surface.id, { measured: true, rows: [] }]));
}

function evaluate(rowsBySurface, extra = {}) {
  const input = {};
  for (const surface of SURFACES) {
    input[surface.id] = rowsBySurface[surface.id] ?? { measured: true, rows: [] };
  }
  return evaluateExternalSignals({ input, ownAddresses: OWN, now: new Date("2026-12-15T01:00:00Z"), ...extra });
}

function runCli(args, env = {}) {
  const cleanEnv = { ...process.env, SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", ...env };
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 30_000, env: cleanEnv });
}

/** Async variant for tests whose fixture server runs in this same event loop. */
function runCliAsync(args, env = {}) {
  const cleanEnv = { ...process.env, SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", ...env };
  const child = spawn(process.execPath, [SCRIPT, ...args], { env: cleanEnv, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, stdout, stderr })));
}

test("all six measured with no external row is green and says the own labels are excluded", () => {
  const result = evaluate({});
  assert.equal(result.state, "no external signal yet");
  assert.equal(result.exitCode, 0);
  assert.equal(result.earliestSignal, null);
  assert.equal(result.surfaces.length, 6);
  assert.ok(result.surfaces.every((surface) => surface.measured && surface.external === 0));
  const report = formatReport(result);
  assert.match(report, /^external-signal: no external signal yet \(green\)/);
  assert.match(report, /excluded by construction: dev-loadgen, our-probe, operator-agent/);
});

test("own provenance labels are excluded by construction, including legacy stored spellings", () => {
  assert.deepEqual([...OWN_PROVENANCE_LABELS], ["dev-loadgen", "our-probe", "operator-agent"]);
  for (const label of ["dev-loadgen", "our-probe", "operator-agent", "synthetic", "test", "own-ci", "own-loadgen", "own-probe"]) {
    assert.equal(isOwnProvenance(label), true, `${label} must be own`);
  }
  assert.equal(isOwnProvenance("unknown-agent"), false);
  assert.equal(eventProvenance({ source: "synthetic" }), "dev-loadgen");
  assert.equal(eventProvenance({ source: "test" }), "our-probe");
  assert.equal(eventProvenance({ source: "real" }), "unknown-agent");

  const result = evaluate({
    "intel402.xyz": {
      measured: true,
      rows: [
        { id: "a", ts: "2026-12-14T10:00:00Z", tool: "intel402/seller", decision: "settled", source: "dev-loadgen", caller_provenance: "own-loadgen", amount_usdc: 0.02, payer: OWN[0] },
        { id: "b", ts: "2026-12-14T10:01:00Z", tool: "intel402/seller", decision: "settled", source: "our-probe", caller_provenance: "own-probe", amount_usdc: 0.02, payer: OWN[0] },
        { id: "c", ts: "2026-12-14T10:02:00Z", tool: "intel402/seller", decision: "settled", source: "operator-agent", caller_provenance: "unknown", amount_usdc: 0.02, payer: OWN[0] },
        { id: "d", ts: "2026-12-14T10:03:00Z", tool: "intel402/seller", decision: "settled", source: "synthetic", caller_provenance: "own-loadgen", amount_usdc: 0.02, payer: OWN[0] },
      ],
    },
  });
  assert.equal(result.state, "no external signal yet");
  assert.equal(result.surfaces.find((surface) => surface.id === "intel402.xyz").excludedOwnLabels, 4);
});

test("a missing instrument is not measured, has no zero count, and never reads as green", () => {
  const rows = emptyRows();
  rows["402board.com"] = { measured: false, reason: "no per-path pageview" };
  const result = evaluate(rows);
  assert.equal(result.state, "not measured");
  assert.equal(result.exitCode, 2);
  const board = result.surfaces.find((surface) => surface.id === "402board.com");
  assert.equal(board.status, "not measured");
  assert.equal(board.external, null);
  assert.equal(board.count, null);
  assert.match(board.reason, /no per-path pageview/);
  const report = formatReport(result);
  assert.match(report, /^external-signal: not measured/);
  assert.match(report, /402board\.com: not measured — no per-path pageview/);
  assert.doesNotMatch(report, /external-signal: no external signal yet/);
});

test("an unreadable row time makes its surface not measured rather than silently zero", () => {
  const rows = emptyRows();
  rows["paystage.xyz"] = {
    measured: true,
    rows: [{ id: 7, address: STRANGER, created_at: "not-a-time" }],
  };
  const result = evaluate(rows);
  assert.equal(result.state, "not measured");
  assert.equal(result.exitCode, 2);
  const paystage = result.surfaces.find((surface) => surface.id === "paystage.xyz");
  assert.equal(paystage.measured, false);
  assert.match(paystage.reason, /no readable time/);
});

test("the earliest signal across surfaces wins and carries surface, evidence row and time", () => {
  const result = evaluate({
    "paystage.xyz": {
      measured: true,
      rows: [{ id: 3, address: STRANGER, tx_hash: "0xlate", amount_usdc: 0.5, created_at: "2026-12-14T12:00:00Z" }],
    },
    "402board.com": {
      measured: true,
      rows: [{ id: "hit-1", path: "/p/0xabc", caller_class: "agent", at: "2026-12-14T09:00:00Z" }],
    },
    "intel402.xyz": {
      measured: true,
      rows: [{ id: "evt-1", ts: "2026-12-14T10:00:00Z", tool: "intel402.seller", decision: "settled", source: "unknown-agent", caller_provenance: "unknown", amount_usdc: 0.02, payer: STRANGER }],
    },
  });
  assert.equal(result.state, "external signal");
  assert.equal(result.exitCode, 10);
  assert.equal(result.totals.externalSignals, 3);
  assert.equal(result.earliestSignal.surface, "402board.com");
  assert.equal(result.earliestSignal.time, "2026-12-14T09:00:00.000Z");
  assert.match(result.earliestSignal.evidence, /402board_hits#hit-1 path=\/p\/0xabc/);
  assert.match(result.earliestSignal.nextLane, /^lane\/402board-com-first-external-reader$/);

  const report = formatReport(result);
  assert.match(report, /external-signal: EXTERNAL SIGNAL — earliest is on 402board\.com at 2026-12-14T09:00:00\.000Z/);
  assert.match(report, /evidence row: 402board_hits#hit-1/);
  assert.match(report, /time: 2026-12-14T09:00:00\.000Z/);
  assert.match(report, /next lane: lane\/402board-com-first-external-reader/);
});

test("each of the six surface selectors names its exact signal and excludes our own rows", () => {
  // paystage.xyz: own address excluded, stranger address is a signal.
  const faucet = selectFaucetDrips(
    [
      { id: 1, address: OWN[0], created_at: "2026-12-14T01:00:00Z" },
      { id: 2, address: STRANGER, tx_hash: "0xabc", amount_usdc: 0.5, created_at: "2026-12-14T02:00:00Z" },
    ],
    OWN,
  );
  assert.equal(faucet.signals.length, 1);
  assert.equal(faucet.signals[0].surface, "paystage.xyz");
  assert.equal(faucet.excludedOwn, 1);

  // vouchguard.app: a wallet-less email pass is not this signal; an own holder wallet is excluded; a stranger holder
  // wallet signals. Production stores the holder in holder_address (#1256); owner_wallet stays a readable fallback.
  const passes = selectVouchguardPasses(
    [
      { id: "p1", holder_address: null, created_at: "2026-12-14T01:00:00Z" },
      { id: "p2", holder_address: OWN[0], created_at: "2026-12-14T01:01:00Z" },
      { id: "p3", holder_address: STRANGER, created_at: "2026-12-14T01:02:00Z" },
      { id: "p4", owner_wallet: `eip155:8453:${OWN[0]}`, created_at: "2026-12-14T01:03:00Z" },
      { id: "p5", owner_wallet: `eip155:8453:${STRANGER}`, created_at: "2026-12-14T01:04:00Z" },
    ],
    OWN,
  );
  assert.equal(passes.signals.length, 2);
  assert.equal(passes.signals[0].surface, "vouchguard.app");
  assert.equal(passes.signals[0].fact.wallet, STRANGER);
  assert.match(passes.signals[0].evidence, /^vouchguard_passes#p3 holder_address=0x1111/);
  assert.equal(passes.excludedNoWallet, 1);
  assert.equal(passes.excludedOwn, 2);

  // 402board.com: a crawler reading directory.json is not a signal; a browser is; a /seller/<address> page (the live
  // route) and a legacy /p/<address> page are both signals.
  const board = selectBoardHits([
    { id: "b1", path: "/directory.json", caller_class: "crawler", at: "2026-12-14T01:00:00Z" },
    { id: "b2", path: "/directory.json", caller_class: "browser", at: "2026-12-14T01:01:00Z" },
    { id: "b3", path: "/p/0xabc", caller_class: "agent", at: "2026-12-14T01:02:00Z" },
    { id: "b4", path: "/seller/0xabc", caller_class: "browser", at: "2026-12-14T01:03:00Z" },
  ]);
  assert.equal(board.signals.length, 3);
  assert.equal(board.excludedCrawlers, 1);
  assert.deepEqual(board.signals.map((signal) => signal.fact.path), ["/directory.json", "/p/0xabc", "/seller/0xabc"]);
  assert.ok(board.signals.every((signal) => signal.surface === "402board.com"));

  // intel402.xyz: a paid unknown-agent call signals; a free unknown-agent call does not.
  const intel = selectIntel402Calls([
    { id: "i1", ts: "2026-12-14T01:00:00Z", tool: "intel402.seller", decision: "answered", source: "unknown-agent", caller_provenance: "unknown", amount_usdc: null, payer: null },
    { id: "i2", ts: "2026-12-14T01:01:00Z", tool: "intel402/seller", decision: "settled", source: "unknown-agent", caller_provenance: "unknown", amount_usdc: 0.02, payer: STRANGER },
  ]);
  assert.equal(intel.signals.length, 1);
  assert.equal(intel.signals[0].surface, "intel402.xyz");
  assert.equal(intel.signals[0].fact.id, "i2");

  // the402pump.fun: own wallet excluded, stranger wallet signals (from wallet or agent_key).
  const pump = selectPumpLaunches(
    [
      { id: 1, player: "own", wallet: OWN[0], created_at: "2026-12-14T01:00:00Z" },
      { id: 2, player: "stranger", wallet: null, agent_key: `wallet:${STRANGER}`, created_at: "2026-12-14T01:01:00Z" },
    ],
    OWN,
  );
  assert.equal(pump.signals.length, 1);
  assert.equal(pump.signals[0].surface, "the402pump.fun");
  assert.equal(pump.signals[0].fact.wallet, STRANGER);

  // mint402.xyz: our own run is excluded (by provenance or by the published own-run list), a third-party mint_requests
  // row signals with the real table named as its evidence row.
  const mint = selectMintRuns(
    [
      { id: "m1", run: "own", source: "our-probe", at: "2026-12-14T01:00:00Z" },
      {
        id: "00000000-0000-4000-8000-000000000010",
        created_at: "2026-12-14T01:00:30Z",
        source_url: "https://example.test/own",
        final_url: "https://example.test/own",
        endpoint_slug: "mint-00000000",
        pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
      },
      {
        id: "00000000-0000-4000-8000-000000000011",
        created_at: "2026-12-14T01:01:00Z",
        source_url: "https://example.test/stranger",
        final_url: "https://example.test/stranger",
        endpoint_slug: "mint-00000001",
        pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
      },
      { id: "m2", run: "third-party", source: "unknown-agent", runner: "external", at: "2026-12-14T01:01:00Z" },
    ],
    ["00000000-0000-4000-8000-000000000010"],
  );
  assert.equal(mint.signals.length, 2);
  assert.equal(mint.excludedOwn, 1);
  assert.equal(mint.excludedOwnLabels, 1);
  assert.equal(mint.signals[0].surface, "mint402.xyz");
  assert.match(mint.signals[0].evidence, /^mint_requests#00000000-0000-4000-8000-000000000011 /);
  assert.match(mint.signals[0].evidence, /endpoint_slug=mint-00000001/);
});

test("an incident row names the surface, evidence row, time and the lane to aim next", () => {
  const result = evaluate({
    "intel402.xyz": {
      measured: true,
      rows: [{ id: "evt-9", ts: "2026-12-14T11:11:11Z", tool: "intel402/seller", decision: "settled", source: "unknown-agent", caller_provenance: "unknown", amount_usdc: 0.02, payer: STRANGER }],
    },
  });
  const row = buildIncidentRow(result.earliestSignal, { now: new Date("2026-12-15T01:00:00Z") });
  assert.match(row.title, /intel402\.xyz/);
  assert.match(row.summary, /intel402\.xyz/);
  assert.match(row.summary, /events#evt-9/);
  assert.match(row.summary, /2026-12-14T11:11:11\.000Z/);
  assert.match(row.summary, /lane\/intel402-xyz-first-external-paid-call/);
  assert.match(row.summary, /dev-loadgen, our-probe, operator-agent/);
  const api = toIncidentApiRow(row);
  assert.deepEqual(Object.keys(api).sort(), ["public", "severity", "status", "summary", "title"]);
  assert.equal(api.status, "open");
});

test("the CLI opens one incident row for a hit and does not repeat it on the next run", () => {
  const dir = mkdtempSync(join(tmpdir(), "external-signal-"));
  const fixture = join(dir, "hit.json");
  const log = join(dir, "incidents.jsonl");
  writeFileSync(
    fixture,
    JSON.stringify({
      surfaces: {
        ...Object.fromEntries(SURFACES.map((surface) => [surface.id, { measured: true, rows: [] }])),
        "vouchguard.app": {
          measured: true,
          rows: [{ id: "pass-7", holder_address: STRANGER, created_at: "2026-12-14T09:09:09Z" }],
        },
      },
    }),
    "utf8",
  );

  const first = runCli(["--fixture", fixture, "--incident-log", log, "--now", "2026-12-15T01:00:00Z"]);
  assert.equal(first.status, 10, first.stderr);
  assert.match(first.stdout, /external-signal: EXTERNAL SIGNAL — earliest is on vouchguard\.app/);
  assert.match(first.stdout, /evidence row: vouchguard_passes#pass-7/);
  assert.match(first.stdout, /next lane: lane\/vouchguard-app-first-external-wallet-pass/);
  assert.match(first.stdout, /incident: opened/);
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]);
  assert.equal(row.surface, "vouchguard.app");
  assert.match(row.summary, /lane\/vouchguard-app-first-external-wallet-pass/);

  const second = runCli(["--fixture", fixture, "--incident-log", log]);
  assert.equal(second.status, 10, second.stderr);
  assert.match(second.stdout, /incident: already open/);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1);
});

test("a hit whose incident row cannot be opened exits 11 instead of reading as not measured", () => {
  const dir = mkdtempSync(join(tmpdir(), "external-signal-incident-fail-"));
  const fixture = join(dir, "hit.json");
  // A directory cannot be appended to as a JSONL file — the write fails, and the hit must stay loud.
  const unwritableLog = mkdtempSync(join(tmpdir(), "external-signal-log-dir-"));
  writeFileSync(
    fixture,
    JSON.stringify({
      surfaces: {
        ...Object.fromEntries(SURFACES.map((surface) => [surface.id, { measured: true, rows: [] }])),
        "paystage.xyz": {
          measured: true,
          rows: [{ id: 42, address: STRANGER, tx_hash: "0xdead", amount_usdc: 0.5, created_at: "2026-12-14T08:08:08Z" }],
        },
      },
    }),
    "utf8",
  );

  const result = runCli(["--fixture", fixture, "--incident-log", unwritableLog, "--now", "2026-12-15T01:00:00Z"]);
  assert.equal(result.status, 11, result.stderr);
  assert.match(result.stderr, /signal found but the incident row could not be opened/);
  assert.match(result.stderr, /incident: FAILED/);
  assert.match(result.stdout, /external-signal: EXTERNAL SIGNAL/);
  assert.doesNotMatch(result.stdout, /^external-signal: not measured/);
});

test("the CLI writes the incident to Supabase and deduplicates by title against an existing row", async () => {
  const dir = mkdtempSync(join(tmpdir(), "external-signal-supabase-"));
  const fixture = join(dir, "hit.json");
  writeFileSync(
    fixture,
    JSON.stringify({
      surfaces: {
        ...Object.fromEntries(SURFACES.map((surface) => [surface.id, { measured: true, rows: [] }])),
        "paystage.xyz": {
          measured: true,
          rows: [{ id: 42, address: STRANGER, tx_hash: "0xdead", amount_usdc: 0.5, created_at: "2026-12-14T08:08:08Z" }],
        },
      },
    }),
    "utf8",
  );

  const incidents = [];
  const received = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && url.pathname.endsWith("/incidents")) {
      res.statusCode = 200;
      res.end(JSON.stringify(incidents));
      return;
    }
    if (req.method === "POST" && url.pathname.endsWith("/incidents")) {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      received.push(body);
      const row = { id: "inc-1", ...body };
      incidents.push(row);
      res.statusCode = 201;
      res.end(JSON.stringify([row]));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const env = {
    SUPABASE_URL: `http://127.0.0.1:${port}`,
    SUPABASE_SERVICE_ROLE_KEY: "fixture-key",
  };

  try {
    const first = await runCliAsync(["--fixture", fixture, "--now", "2026-12-15T01:00:00Z"], env);
    assert.equal(first.status, 10, first.stderr);
    assert.match(first.stdout, /incident: opened #inc-1 "External signal on paystage\.xyz/);
    assert.equal(received.length, 1);
    assert.deepEqual(Object.keys(received[0]).sort(), ["public", "severity", "status", "summary", "title"]);
    assert.match(received[0].summary, /faucet_drips#42/);
    assert.match(received[0].summary, /lane\/paystage-xyz-first-external-faucet-drip/);
    assert.match(received[0].title, /paystage\.xyz/);
    assert.match(received[0].summary, /2026-12-14T08:08:08\.000Z/);

    const second = await runCliAsync(["--fixture", fixture, "--now", "2026-12-15T01:00:00Z"], env);
    assert.equal(second.status, 10, second.stderr);
    assert.equal(received.length, 1, "a second run must not open a second incident row");
    assert.match(second.stdout, /incident: already open \(inc-1\)/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the CLI reports not measured and exits 2 when a fixture omits an instrument", () => {
  const dir = mkdtempSync(join(tmpdir(), "external-signal-missing-"));
  const fixture = join(dir, "missing.json");
  writeFileSync(
    fixture,
    JSON.stringify({
      surfaces: {
        ...Object.fromEntries(SURFACES.map((surface) => [surface.id, { measured: true, rows: [] }])),
        "mint402.xyz": { measured: false, reason: "mint writes no run record" },
      },
    }),
    "utf8",
  );
  const result = runCli(["--fixture", fixture]);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stdout, /^external-signal: not measured/);
  assert.match(result.stdout, /mint402\.xyz: not measured — mint writes no run record/);
  assert.doesNotMatch(result.stdout, /no external signal yet/);
});

test("the committed today fixture is green", () => {
  const fixture = fileURLToPath(new URL("./fixtures/external-signal-today.json", import.meta.url));
  const result = runCli(["--fixture", fixture]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^external-signal: no external signal yet \(green\)/);
});

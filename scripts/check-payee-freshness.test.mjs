/**
 * #1361 — the freshness check must fail on the two conditions the row names, not just pass a happy path.
 * A local HTTP server stands in for GET /wallets/<address>, so no socket to production is opened.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateFreshness, readPayeeSet, sampleAddresses } from "./check-payee-freshness.mjs";

const SCRIPT = fileURLToPath(new URL("./check-payee-freshness.mjs", import.meta.url));
const A = "0x209693bc6afc0c5328ba36faf03c514ef312287c";
const B = "0x000000000000000000000000000000000000dead";
const NOW = "2026-12-16T12:00:00.000Z";

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("check-payee-freshness CLI timed out"));
    }, 20_000);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

test("sampleAddresses is deterministic and includes both ends", () => {
  const list = Array.from({ length: 10 }, (_, i) => `0x${String(i).padStart(40, "0")}`);
  const s = sampleAddresses(list, 3);
  assert.equal(s.length, 3);
  assert.equal(s[0], list[0]);
  assert.equal(s.at(-1), list.at(-1));
  assert.deepEqual(sampleAddresses(list, 3), s);
});

test("evaluateFreshness fails a stale last_collected_at (>48h)", () => {
  const stale = "2026-12-14T11:59:00.000Z";
  const r = evaluateFreshness({
    probes: [{
      address: A,
      body: {
        last_collected_at: stale,
        observation_count: 5,
        observations: Array.from({ length: 5 }, () => ({ observed_at: stale })),
      },
    }],
    now: new Date(NOW),
    maxAgeHours: 48,
  });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes("last_collected_at") && /older than the 48h limit/.test(p)));
});

test("evaluateFreshness fails a fresh store when a sampled address's newest observation is stale", () => {
  // Store-level last_collected_at is 12-18 (fresh at 2026-12-19T12:00Z), but this address's newest
  // observation is 12-17 (>48h old). The store-wide clock must not hide the per-address lag.
  const r = evaluateFreshness({
    probes: [{
      address: A,
      body: {
        last_collected_at: "2026-12-18T17:33:28.27Z",
        observation_count: 3,
        observations: [
          { observed_at: "2026-12-17T09:15:00Z", field: "code", value: false },
          { observed_at: "2026-12-16T09:15:00Z", field: "code", value: false },
          { observed_at: "2026-12-15T09:15:00Z", field: "code", value: false },
        ],
      },
    }],
    now: new Date("2026-12-19T12:00:00.000Z"),
    maxAgeHours: 48,
  });
  assert.equal(r.ok, false);
  assert.ok(
    r.problems.some((p) => p.includes(A) && /newest observed_at .* older than the 48h limit/.test(p)),
    r.problems.join("\n"),
  );
  assert.equal(r.addresses[0].newest_observed_at, "2026-12-17T09:15:00Z");
});

test("evaluateFreshness passes when store-level and per-address newest observations are within max age", () => {
  const r = evaluateFreshness({
    probes: [{
      address: A,
      body: {
        last_collected_at: "2026-12-18T17:33:28.27Z",
        observation_count: 2,
        observations: [
          { observed_at: "2026-12-18T17:33:28.27Z", field: "code", value: false },
          { observed_at: "2026-12-17T09:15:00Z", field: "code", value: false },
        ],
      },
    }],
    now: new Date("2026-12-19T12:00:00.000Z"),
    maxAgeHours: 48,
  });
  assert.equal(r.ok, true, r.problems.join("\n"));
  assert.equal(r.last_collected_at, "2026-12-18T17:33:28.27Z");
  assert.equal(r.addresses[0].newest_observed_at, "2026-12-18T17:33:28.27Z");
});

test("evaluateFreshness fails observations that carry no valid observed_at", () => {
  const r = evaluateFreshness({
    probes: [{
      address: A,
      body: { last_collected_at: NOW, observation_count: 1, observations: [{ field: "code" }] },
    }],
    now: new Date(NOW),
    maxAgeHours: 48,
  });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /no valid observed_at/.test(p)));
});

test("evaluateFreshness fails a sampled payee with zero rows", () => {
  const r = evaluateFreshness({
    probes: [{ address: A, body: { last_collected_at: NOW, observation_count: 0, observations: [] } }],
    now: new Date(NOW),
    maxAgeHours: 48,
  });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /zero observations after a run/.test(p)));
});

test("evaluateFreshness fails when last_collected_at is null or missing", () => {
  const r = evaluateFreshness({
    probes: [{ address: A, body: { last_collected_at: null, observation_count: 0, observations: [] } }],
    now: new Date(NOW),
  });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /never been collected/.test(p)));
});

test("CLI passes a fresh store through a local HTTP server", async () => {
  await withServer((req, res) => {
    const address = req.url?.split("/").pop();
    json(res, 200, {
      schema: "paystage.payee-categories.v1",
      address,
      last_collected_at: "2026-12-16T10:00:00.000Z",
      observation_count: 2,
      observations: [
        { observed_at: "2026-12-16T10:00:00.000Z", field: "code" },
        { observed_at: "2026-12-16T09:00:00.000Z", field: "nonce" },
      ],
      labels: [],
      disagreements: [],
    });
  }, async (base) => {
    const r = await runCli(["--base-url", base, "--address", A, "--address", B, "--now", NOW]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /check-payee-freshness: ok/);
  });
});

test("CLI exits 1 when the route is stale", async () => {
  await withServer((req, res) => {
    const address = req.url?.split("/").pop();
    json(res, 200, {
      address,
      last_collected_at: "2026-12-14T00:00:00.000Z",
      observation_count: 1,
      observations: [{ observed_at: "2026-12-14T00:00:00.000Z", field: "code" }],
    });
  }, async (base) => {
    const r = await runCli(["--base-url", base, "--address", A, "--now", NOW]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /older than the 48h limit/);
  });
});

test("CLI exits 1 when a sampled payee has zero rows", async () => {
  await withServer((req, res) => {
    const address = req.url?.split("/").pop();
    json(res, 200, {
      address,
      last_collected_at: "2026-12-16T10:00:00.000Z",
      observation_count: address === A ? 0 : 2,
      observations: address === A
        ? []
        : [
            { observed_at: "2026-12-16T10:00:00.000Z", field: "code" },
            { observed_at: "2026-12-16T09:00:00.000Z", field: "nonce" },
          ],
    });
  }, async (base) => {
    const r = await runCli(["--base-url", base, "--address", A, "--address", B, "--now", NOW]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /zero observations after a run/);
  });
});

test("CLI exits 1 for store-level 12-18 with a sampled address's newest observation 12-17", async () => {
  await withServer((req, res) => {
    const address = req.url?.split("/").pop();
    json(res, 200, {
      address,
      last_collected_at: "2026-12-18T17:33:28.27Z",
      observation_count: 1,
      observations: [{ observed_at: "2026-12-17T09:15:00Z", field: "code", value: false }],
    });
  }, async (base) => {
    const r = await runCli([
      "--base-url", base, "--address", A, "--now", "2026-12-19T12:00:00.000Z", "--max-age-hours", "36",
    ]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /newest observed_at .* older than the 36h limit/);
    assert.doesNotMatch(r.stderr, /last_collected_at .* older than/);
  });
});

test("CLI exits 1 on the old response shape that has no last_collected_at", async () => {
  await withServer((req, res) => {
    const address = req.url?.split("/").pop();
    json(res, 200, { schema: "paystage.payee-categories.v1", address, labels: [], observations: [], disagreements: [] });
  }, async (base) => {
    const r = await runCli(["--base-url", base, "--address", A, "--now", NOW]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /last_collected_at is missing/);
  });
});

test("a non-EVM payee is probed, not skipped: the sample covers all three address shapes", async () => {
  // #1734: once the non-EVM collector writes rows, /wallets/<solana> is a real read. The freshness
  // check must not keep treating those payees as unprobeable, or the 107 rows could go stale unnoticed.
  const SOL = "9MkM5Ra48KFcSv9HDQ8sb3C3r5HjouEwGQ6sp1cx1vde";
  const seen = [];
  await withServer((req, res) => {
    const address = decodeURIComponent(req.url?.split("/").pop() ?? "");
    seen.push(address);
    json(res, 200, {
      address,
      last_collected_at: "2026-12-16T10:00:00.000Z",
      observation_count: 3,
      observations: [
        { field: "code", observed_at: "2026-12-16T09:00:00.000Z" },
        { field: "holds_asset", observed_at: "2026-12-16T09:00:00.000Z" },
        { field: "tx_count", observed_at: "2026-12-16T09:00:00.000Z" },
      ],
    });
  }, async (base) => {
    const r = await runCli(["--base-url", base, "--address", A, "--address", SOL, "--now", NOW]);
    assert.equal(r.status, 0, r.stderr);
  });
  assert.deepEqual(seen.sort(), [A, SOL].sort());
});

test("readPayeeSet samples the EVM subset and labels non-EVM payees instead of rejecting them", () => {
  const SOL = "9MkM5Ra48KFcSv9HDQ8sb3C3r5HjouEwGQ6sp1cx1vde";
  const set = readPayeeSet(JSON.stringify({ payees: [A, SOL] }));
  assert.deepEqual(set.evm, [A]);
  assert.deepEqual(set.nonEvm, [SOL]);
  assert.throws(() => readPayeeSet(JSON.stringify({ payees: [`0x${"0".repeat(40)}`] })), /zero address is not a payee/);
});

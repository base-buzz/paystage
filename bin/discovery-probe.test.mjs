/**
 * #1247 — the probe covers all six files, records {file, status, real, clientFamily} per host, calls a
 * 200-HTML homepage not real, writes the dated JSON, and never fabricates an absent for a network error.
 *
 *   node --test bin/discovery-probe.test.mjs
 *
 * No test touches a real host: two local HTTP servers stand in, one serving valid files and one serving an
 * HTML soft-404 at every path.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  DISCOVERY_FILES,
  isStructurallyValid,
  probeHost,
  loadTopSellers,
  summarize,
} from "./discovery-probe.mjs";

const SCRIPT = new URL("./discovery-probe.mjs", import.meta.url).pathname;
const execFileP = promisify(execFile);

const VALID = {
  "/llms.txt": {
    type: "text/plain; charset=utf-8",
    body: "# Test seller\n\nThis file gives an agent the map of the API and its prices.\n",
  },
  "/sitemap.xml": {
    type: "application/xml",
    body: '<?xml version="1.0"?><urlset><url><loc>https://seller.example/</loc></url></urlset>',
  },
  "/.well-known/x402": {
    type: "application/json",
    body: JSON.stringify({ version: 1, resources: ["https://seller.example/v1/paid"] }),
  },
  "/openapi.json": {
    type: "application/json",
    body: JSON.stringify({ openapi: "3.1.0", paths: { "/v1/paid": {} } }),
  },
  "/.well-known/mcp.json": {
    type: "application/json",
    body: JSON.stringify({ name: "seller", transports: [{ type: "streamable-http", url: "https://seller.example/mcp" }] }),
  },
  "/.well-known/agent-registration.json": {
    type: "application/json",
    body: JSON.stringify({ schema: "agent-registration/1", name: "Seller", url: "https://seller.example" }),
  },
};

async function withServers(fn) {
  const valid = createServer((req, res) => {
    const hit = VALID[req.url];
    if (!hit) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": hit.type });
    res.end(hit.body);
  });
  const html = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><head><title>Home</title></head><body><h1>Not here</h1></body></html>");
  });
  await Promise.all([
    new Promise((r) => valid.listen(0, "127.0.0.1", r)),
    new Promise((r) => html.listen(0, "127.0.0.1", r)),
  ]);
  try {
    return await fn({
      valid: `http://127.0.0.1:${valid.address().port}`,
      html: `http://127.0.0.1:${html.address().port}`,
    });
  } finally {
    await Promise.all([
      new Promise((r) => valid.close(r)),
      new Promise((r) => html.close(r)),
    ]);
  }
}

test("the real predicate accepts structurally valid files and rejects HTML / wrong-shape JSON", () => {
  for (const file of DISCOVERY_FILES) {
    const hit = VALID[file.path];
    assert.equal(isStructurallyValid(file, { status: 200, contentType: hit.type, body: hit.body }), true, file.file);
    assert.equal(
      isStructurallyValid(file, { status: 200, contentType: "text/html", body: "<!doctype html><html></html>" }),
      false,
      `${file.file} HTML homepage must not be real`,
    );
    assert.equal(
      isStructurallyValid(file, { status: 200, contentType: "application/json", body: '{"error":"not found"}' }),
      false,
      `${file.file} JSON error envelope must not be real`,
    );
    assert.equal(isStructurallyValid(file, { status: 404, contentType: hit.type, body: hit.body }), false);
  }
});

test("#1630: the x402 predicate accepts the pricing{} and openapi pointer manifest shapes", () => {
  const file = { file: "/.well-known/x402", path: "/.well-known/x402" };
  const pricing = JSON.stringify({ name: "Prompt Leak Canary", pricing: { new: "$0.05 USDC", report: "$0.05 USDC" } });
  const pointer = JSON.stringify({ x402Version: 2, openapi: "https://api.example/openapi.json", mcp: "https://api.example/mcp" });
  assert.equal(isStructurallyValid(file, { status: 200, contentType: "application/json", body: pricing }), true);
  assert.equal(isStructurallyValid(file, { status: 200, contentType: "application/json", body: pointer }), true);
});

test("probeHost records {file, status, real, clientFamily} for all six files", async () => {
  await withServers(async ({ valid, html }) => {
    const good = await probeHost({ host: valid.replace(/^http:\/\//, ""), rank: 1 }, { scheme: "http", timeoutMs: 2000 });
    assert.equal(good.host, valid.replace(/^http:\/\//, ""));
    assert.equal(good.rank, 1);
    assert.equal(good.results.length, 6);
    assert.deepEqual(good.results.map((r) => r.file), DISCOVERY_FILES.map((f) => f.file));
    for (const row of good.results) {
      assert.deepEqual(Object.keys(row).sort(), ["clientFamily", "file", "real", "status"]);
      assert.equal(row.status, 200);
      assert.equal(row.real, true, `${row.file} should be real`);
      assert.equal(row.clientFamily, DISCOVERY_FILES.find((f) => f.file === row.file).clientFamily);
    }

    const soft = await probeHost({ host: html.replace(/^http:\/\//, ""), rank: 2 }, { scheme: "http", timeoutMs: 2000 });
    assert.equal(soft.results.length, 6);
    for (const row of soft.results) {
      assert.equal(row.status, 200, "the server answered 200 with its homepage");
      assert.equal(row.real, false, `${row.file} must not count an HTML homepage as real`);
    }
    const summary = summarize([good, soft]);
    assert.equal(summary.hosts, 2);
    assert.equal(summary.files, 6);
    assert.equal(summary.anyReal, 1);
    assert.equal(summary.noneReal, 1);
    for (const stat of Object.values(summary.perFile)) {
      assert.equal(stat.status200, 2);
      assert.equal(stat.real, 1);
    }
  });
});

test("a network error records status 0 and real false, not a fabricated absent", async () => {
  const out = await probeHost(
    { host: "127.0.0.1:1", rank: 1 },
    { scheme: "http", timeoutMs: 300, fetchImpl: () => Promise.reject(new Error("connect ECONNREFUSED")) },
  );
  assert.equal(out.results.length, 6);
  for (const row of out.results) {
    assert.equal(row.status, 0);
    assert.equal(row.real, false);
    assert.deepEqual(Object.keys(row).sort(), ["clientFamily", "file", "real", "status"]);
  }
});

test("the CLI writes the dated JSON with per-host records and the summary", async () => {
  await withServers(async ({ valid, html }) => {
    const dir = mkdtempSync(join(tmpdir(), "discovery-probe-"));
    const hostsFile = join(dir, "hosts.json");
    const outFile = join(dir, "discovery-probe-2026-12-14.json");
    writeFileSync(
      hostsFile,
      JSON.stringify([
        { host: valid.replace(/^http:\/\//, ""), operator: "good" },
        { host: html.replace(/^http:\/\//, ""), operator: "soft" },
      ]),
    );
    const run = await execFileP(
      process.execPath,
      [
        SCRIPT,
        "--hosts-file",
        hostsFile,
        "--scheme",
        "http",
        "--date",
        "2026-12-14",
        "--out",
        outFile,
        "--timeout",
        "2000",
        "--concurrency",
        "2",
        "--json",
      ],
      { encoding: "utf8" },
    );
    const stdout = JSON.parse(run.stdout);
    const written = JSON.parse(readFileSync(outFile, "utf8"));
    for (const snap of [stdout, written]) {
      assert.equal(snap.schema, "discovery-probe/1");
      assert.equal(snap.date, "2026-12-14");
      assert.equal(snap.files.length, 6);
      assert.equal(snap.hosts.length, 2);
      assert.equal(snap.hosts[0].results.length, 6);
      assert.equal(snap.summary.anyReal, 1);
      assert.equal(snap.summary.noneReal, 1);
      assert.equal(snap.summary.perFile["/.well-known/mcp.json"].real, 1);
      for (const host of snap.hosts) {
        for (const row of host.results) {
          assert.deepEqual(Object.keys(row).sort(), ["clientFamily", "file", "real", "status"]);
        }
      }
    }
  });
});

test("the top-seller loader reads the top N from a buyer-list fixture in income order", () => {
  const dir = mkdtempSync(join(tmpdir(), "discovery-top-"));
  mkdirSync(join(dir, "docs/state"), { recursive: true });
  writeFileSync(
    join(dir, "docs/state/buyer-list.json"),
    JSON.stringify({
      operatorsList: Array.from({ length: 25 }, (_, i) => ({
        operator: `seller-${i + 1}.example`,
        hosts: [`api.seller-${i + 1}.example`],
        contact: `https://api.seller-${i + 1}.example/`,
        income7dUsd: 1000 - i,
      })),
    }),
  );
  const hosts = loadTopSellers({ root: dir, limit: 20 });
  assert.equal(hosts.length, 20);
  assert.equal(hosts[0].host, "api.seller-1.example");
  assert.equal(hosts[0].rank, 1);
  assert.equal(hosts[19].host, "api.seller-20.example");
});

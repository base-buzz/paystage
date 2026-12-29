/**
 * The starter check's assertions, proven offline.
 *
 * `starter/check.mjs` used to be run in push CI against the live api.paystage.xyz, so a slow or
 * flaky host could fail an unrelated commit (2026-12-27/28, HTTP 524 gateway timeouts). The
 * script now takes its two base URLs from the environment (`PAYSTAGE_STARTER_MCP_URL`,
 * `PAYSTAGE_STARTER_API_URL`), and this fixture serves both endpoints on 127.0.0.1 so the
 * starter's parsing and assertions are exercised without any live host.
 *
 *   node --test starter/check.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStarterFixtureServer } from "../scripts/fixtures/starter-offline-server.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STARTER = join(ROOT, "starter", "check.mjs");

function runStarter(env) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [STARTER], { cwd: ROOT, env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test("starter/check.mjs passes against the offline fixture and prints the verdict", async () => {
  const server = createStarterFixtureServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    const result = await runStarter({
      PAYSTAGE_STARTER_MCP_URL: `http://127.0.0.1:${port}/mcp`,
      PAYSTAGE_STARTER_API_URL: `http://127.0.0.1:${port}`,
    });
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /mcp:\s+10 tools/);
    assert.match(result.stdout, /verdict:\s+do_not_pay — amount 12\.5 USDC exceeds max_amount 0\.05 USDC/);
    assert.match(result.stdout, /starter: endpoint answers/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("starter/check.mjs fails when the endpoint returns the wrong verdict", async () => {
  const server = createStarterFixtureServer();
  // Replace the verdict with a permissive one: the starter must refuse it.
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    if (req.url === "/mcp") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(req.method === "POST" ? { jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "paystage" }, tools: Array.from({ length: 10 }, (_, i) => ({ name: `t${i}` })) } } : {}));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ decision: "pay", reasons: ["ok"] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    const result = await runStarter({
      PAYSTAGE_STARTER_MCP_URL: `http://127.0.0.1:${port}/mcp`,
      PAYSTAGE_STARTER_API_URL: `http://127.0.0.1:${port}`,
    });
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /expected do_not_pay/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

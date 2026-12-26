#!/usr/bin/env node
/**
 * #2093 — the live faucet check treats a downstream 502 as advisory so a flaky third-party RPC
 * cannot fail the gate, while a real faucet failure still turns it red.
 *
 * Offline: a fake `curl` on PATH answers each run, so no socket is opened.
 *
 *   node --test scripts/check-faucet-live.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const ROOT = new URL("..", import.meta.url).pathname;
const SCRIPT = join(ROOT, "scripts/check-faucet-live.mjs");
const EXAMPLE = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/faucet-example.json"), "utf8"));
const { PATH: BASE_PATH = "" } = process.env;

function runWithFakeCurl(status, body) {
  const dir = mkdtempSync(join(tmpdir(), "faucet-live-"));
  const curl = join(dir, "curl");
  const payload = `${body}\n${status}`;
  writeFileSync(
    curl,
    `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(payload)});\n`,
    { mode: 0o755 },
  );
  try {
    return spawnSync(process.execPath, [SCRIPT], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${BASE_PATH}` },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a downstream 502 is advisory: exit 0 and prints the 502 and the URL", () => {
  const result = runWithFakeCurl(
    502,
    JSON.stringify({ error: "the faucet could not send right now — nothing was recorded, so this address can try again" }),
  );
  assert.equal(result.status, 0, result.stderr);
  const output = `${result.stdout}${result.stderr}`;
  assert.match(output, /advisory/i);
  assert.match(output, /HTTP 502/);
  assert.ok(output.includes(EXAMPLE.url), `expected ${EXAMPLE.url} in output:\n${output}`);
});

test("a 400 from the faucet still fails with exit 10", () => {
  const result = runWithFakeCurl(400, JSON.stringify({ error: "address is not a 0x-prefixed 20-byte hex address" }));
  assert.equal(result.status, 10, `${result.stdout}${result.stderr}`);
  assert.match(result.stderr, /HTTP 400/);
  assert.ok(result.stderr.includes(EXAMPLE.url));
});

test("a 503 from the faucet still fails with exit 10", () => {
  const result = runWithFakeCurl(503, JSON.stringify({ error: "faucet is not configured on this deployment" }));
  assert.equal(result.status, 10, `${result.stdout}${result.stderr}`);
  assert.match(result.stderr, /HTTP 503/);
});

#!/usr/bin/env node
/**
 * Negative tests for the MCP x402 superset guard (#1293).
 *
 * A guard that has only ever passed is an assumption: each case takes the real snapshot, breaks one source or one
 * promised fact, and asserts the guard notices. Unreadable sources are exit 2; content drift is exit 1.
 *
 *   node --test scripts/check-mcp-x402-superset.test.mjs
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SOURCE_FILES, evaluate, loadSnapshot, readSource } from "./check-mcp-x402-superset.mjs";

const snapshot = loadSnapshot();
const fresh = () => JSON.parse(JSON.stringify(snapshot));

test("the real snapshot passes the guard", () => {
  assert.deepEqual(evaluate(snapshot), []);
});

test("every source is readable and has its own artifact", () => {
  for (const id of Object.keys(SOURCE_FILES)) {
    assert.ok(Array.isArray(snapshot.sources[id].endpoints), `${id} has an endpoints array`);
  }
});

for (const id of Object.keys(SOURCE_FILES)) {
  test(`a missing ${id} source is unreadable`, () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-superset-"));
    try {
      cpSync(snapshot.dir, dir, { recursive: true });
      rmSync(join(dir, SOURCE_FILES[id]));
      assert.throws(() => readSource(dir, id), new RegExp(`source ${id} unreadable`));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`a corrupt ${id} source is unreadable`, () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-superset-"));
    try {
      cpSync(snapshot.dir, dir, { recursive: true });
      writeFileSync(join(dir, SOURCE_FILES[id]), "{ not json");
      assert.throws(() => readSource(dir, id), new RegExp(`source ${id} unreadable`));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("the guard catches a missing x402helper row", () => {
  const broken = fresh();
  broken.index.rows = broken.index.rows.filter((row) => row.url !== "https://x402helper.xyz/mcp");
  assert.match(evaluate(broken).join("\n"), /x402helper/);
});

test("the guard catches x402helper losing a tool", () => {
  const broken = fresh();
  const row = broken.index.rows.find((entry) => entry.url === "https://x402helper.xyz/mcp");
  row.tools = row.tools.slice(0, 6);
  assert.match(evaluate(broken).join("\n"), /7 MCP tools/);
});

test("the guard catches a missing official-registry server", () => {
  const broken = fresh();
  broken.index.rows = broken.index.rows.filter((row) => row.server !== "ai.firmbrain/x402-services");
  assert.match(evaluate(broken).join("\n"), /ai\.firmbrain\/x402-services/);
});

test("the guard catches a row count that no longer derives from the list", () => {
  const broken = fresh();
  broken.index.counts.totalRows += 1;
  assert.match(evaluate(broken).join("\n"), /totalRows/);
});

test("the guard catches a duplicate endpoint row", () => {
  const broken = fresh();
  broken.index.rows.push({ ...broken.index.rows[0] });
  assert.match(evaluate(broken).join("\n"), /duplicate endpoint URL/);
});

test("a source file that claims it is unreadable fails the check rather than reading as empty", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-superset-"));
  try {
    cpSync(snapshot.dir, dir, { recursive: true });
    const full = join(dir, SOURCE_FILES["cdp-discovery"]);
    const parsed = JSON.parse(readFileSync(full, "utf8"));
    parsed.readable = false;
    writeFileSync(full, JSON.stringify(parsed));
    assert.throws(() => readSource(dir, "cdp-discovery"), /source cdp-discovery unreadable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

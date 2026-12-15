#!/usr/bin/env node
/**
 * The guard's own tests (#1118). The contract is the exit code:
 *
 *   0  every count key names its window, or records why it is windowless
 *   1  a bare `transfers` / `payers` / `income` / `uptime` / `calls` key
 *   2  an artefact cannot be parsed
 *
 * The fixtures live in a temporary directory and the guard is run as a child process, so the test
 * proves the exit codes CI reads rather than re-implementing the walk in the test.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

const GUARD = new URL("./check-window-fields.mjs", import.meta.url).pathname;

/** A temp root with exactly the files given; the caller removes it. */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "window-fields-"));
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`);
  }
  return root;
}

function run(root) {
  const result = spawnSync(process.execPath, [GUARD, "--root", root], { encoding: "utf8" });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

test("a bare window-less count key fails with exit 1", () => {
  const root = fixture({ "market.json": { totals: { transfers: 10 } } });
  try {
    const { status, stderr } = run(root);
    assert.equal(status, 1);
    assert.match(stderr, /totals\.transfers/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a nested bare key inside an array is found and named", () => {
  const root = fixture({ "market.json": { rows: [{ host: "a", payers: 2 }, { host: "b", payers: 3 }] } });
  try {
    const { status, stderr } = run(root);
    assert.equal(status, 1);
    assert.match(stderr, /rows\[\]\.payers/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a renamed key passes with exit 0", () => {
  const root = fixture({
    "market.json": { totals: { transfers7d: 10, payers30d: 4, income7dUsd: 1.5, uptime72h: 99, calls30d: 7 } },
  });
  try {
    assert.equal(run(root).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a bare key with a recorded windowless reason passes", () => {
  const root = fixture({
    "disclosure.json": {
      windowless: {
        "rows[].uptime": "a disclosure status — published / not published / unknown — not a count, so there is no window to name",
      },
      rows: [{ name: "A", uptime: "not published" }, { name: "B", uptime: "unknown" }],
    },
  });
  try {
    assert.equal(run(root).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a reason for one key path does not excuse a different path", () => {
  const root = fixture({
    "disclosure.json": {
      windowless: { "rows[].uptime": "a disclosure status, not a count" },
      rows: [{ uptime: "unknown" }],
      totals: { transfers: 3 },
    },
  });
  try {
    const { status, stderr } = run(root);
    assert.equal(status, 1);
    assert.match(stderr, /totals\.transfers/);
    assert.doesNotMatch(stderr, /rows\[\]\.uptime/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unparseable artefact exits 2", () => {
  const root = fixture({ "broken.json": "{ not json" });
  try {
    const { status, stderr } = run(root);
    assert.equal(status, 2);
    assert.match(stderr, /cannot parse broken\.json/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unparseable JSONL line exits 2 and names the line", () => {
  const root = fixture({ "series.jsonl": '{"week":"2026-W49","transfers7d":3}\nnot json\n' });
  try {
    const { status, stderr } = run(root);
    assert.equal(status, 2);
    assert.match(stderr, /series\.jsonl:2/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the committed tree is clean", () => {
  const root = new URL("..", import.meta.url).pathname;
  const { status, stdout } = run(root);
  assert.equal(status, 0, stdout);
  assert.match(stdout, /clean/);
});

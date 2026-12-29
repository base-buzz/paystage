#!/usr/bin/env node
/**
 * #1752 — the one-shot payee guard's own negative cases.
 *
 * Runs `check-one-shot-payees.mjs` against mutated copies of the files it reads, so the guard's
 * refusal is proven rather than assumed: a drifted sampled address, a missing host, an asserted
 * wallet family, a payee field that links to one address, and a class label dropped from the panel.
 * Every case must exit 1 (or 2 for unreadable input); the unmodified tree must exit 0.
 *
 *   node --test scripts/check-one-shot-payees.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = join(ROOT, "scripts/check-one-shot-payees.mjs");
const TOUCHED = [
  "docs/state/payee-collection-additions-2026-12-18.json",
  "apps/console/src/lib/one-shot-payees.ts",
  "apps/console/src/lib/scan.ts",
  "apps/console/src/components/board-site/HostPayeeCensusPanel.tsx",
];

function sandbox(mutate) {
  const dir = mkdtempSync(join(tmpdir(), "one-shot-"));
  for (const rel of TOUCHED) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    cpSync(join(ROOT, rel), join(dir, rel));
  }
  cpSync(GUARD, join(dir, "scripts/check-one-shot-payees.mjs"));
  mutate(dir);
  return dir;
}

function run(dir) {
  return spawnSync(process.execPath, [join(dir, "scripts/check-one-shot-payees.mjs")], { encoding: "utf8" });
}

function edit(dir, rel, from, to) {
  const path = join(dir, rel);
  const text = readFileSync(path, "utf8");
  assert.ok(text.includes(from), `fixture: ${rel} does not contain ${from}`);
  writeFileSync(path, text.replace(from, to));
}

test("the committed tree passes", () => {
  const dir = sandbox(() => {});
  try {
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /assert no wallet family/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a drifted sampled address fails", () => {
  const dir = sandbox((d) => edit(d, "apps/console/src/lib/one-shot-payees.ts", "0x52c5fb75eb9fc0e2e119f404c28080d733ec9b0b", "0x0000000000000000000000000000000000000002"));
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /x402\.tavily\.com: sampled address/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a host missing from the list fails", () => {
  const dir = sandbox((d) => {
    const path = join(d, "apps/console/src/lib/one-shot-payees.ts");
    const text = readFileSync(path, "utf8");
    const without = text.replace(/\n\s*\{\n\s*host: "parallelmpp\.dev",[\s\S]*?\n\s*\},/, "");
    assert.notEqual(without, text, "fixture: the parallelmpp.dev record was not found");
    writeFileSync(path, without);
  });
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /parallelmpp\.dev is classified per-request payee but is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a wallet family asserted beside a one-shot payee fails", () => {
  const dir = sandbox((d) =>
    edit(
      d,
      "apps/console/src/lib/one-shot-payees.ts",
      "sampledAddress: \"0x5a8f9756812d5a1fd03fb0a23b48f6002d44cb98\",",
      "sampledAddress: \"0x5a8f9756812d5a1fd03fb0a23b48f6002d44cb98\", // one-shot payee, HD wallet derivation",
    ),
  );
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /asserts "HD wallet"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a payee field that links to one address fails", () => {
  const dir = sandbox((d) => edit(d, "apps/console/src/lib/scan.ts", "href: oneShot ? null : evmPayee", "href: evmPayee"));
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /still links a one-shot host's payee field/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a panel that drops the class label fails", () => {
  const dir = sandbox((d) =>
    edit(d, "apps/console/src/components/board-site/HostPayeeCensusPanel.tsx", "<strong>{ONE_SHOT_PAYEE_LABEL}</strong>", "<strong>{row.payee_set?.[0]}</strong>"),
  );
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /one-shot payee field does not print the class label/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the committed record losing the per-request classification fails", () => {
  const dir = sandbox((d) =>
    edit(d, "docs/state/payee-collection-additions-2026-12-18.json", '"classification": "per-request payee"', '"classification": "stable payee"'),
  );
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /carries no per-request payee classification|does not classify it per-request payee/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
/**
 * Negative fixture for `check-staged-secrets.mjs` (audit MEDIUM-1, 2026-12-29).
 *
 * The audit found a real 64-hex private key in public tests, passed straight into viem's
 * `privateKeyToAccount`. The old rule only looked for `private_key|secret|mnemonic`, so the camelCase
 * call site was invisible. This test pins the new rule and the digest allowlist:
 *
 *   - an unknown 64-hex literal passed to `privateKeyToAccount` is refused;
 *   - the documented anvil/hardhat fixtures are allowlisted by SHA-256 digest, not by key literal;
 *   - the old rule still fires on `private_key = "0x…"`;
 *   - the CLI exits 1 on a staged unknown key.
 *
 *   node --test scripts/check-staged-secrets.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { KNOWN_TEST_KEYS, keyDigest, scanLines } from "./check-staged-secrets.mjs";

const SCRIPT = new URL("./check-staged-secrets.mjs", import.meta.url).pathname;

// Built at runtime so this file carries no 64-hex private key literal.
const UNKNOWN = "0x" + "ab".repeat(32);

/**
 * The ten documented anvil/hardhat development accounts #0..#9, stored as 16-hex SHA-256 prefixes. These are
 * the same public fixtures `check-staged-secrets.mjs` allowlists. Neither the keys nor any 64-hex digest is
 * stored here, so the file contains no 64-hex string for push protection to flag.
 */
const KNOWN_TEST_KEY_PREFIXES = [
  "095101cf732c298a",
  "59feecfa04eb096b",
  "5de22089c247b9b2",
  "60a09e4357868c1e",
  "b69d88ff1ad5834a",
  "b6b9ee08c38f62da",
  "bb4978fbe7638de8",
  "be394de37f9d6cf6",
  "dd0102d1cd0c6ac7",
  "f02322197a196ceb",
];

test("an unknown 64-hex literal passed to privateKeyToAccount is refused", () => {
  const findings = scanLines([`const wallet = privateKeyToAccount("${UNKNOWN}");`]);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /privateKeyToAccount/);
});

test("the allowlist holds the ten anvil digest prefixes, not key literals", () => {
  assert.equal(KNOWN_TEST_KEYS.size, KNOWN_TEST_KEY_PREFIXES.length);
  for (const prefix of KNOWN_TEST_KEY_PREFIXES) assert.ok(KNOWN_TEST_KEYS.has(prefix), prefix);
  // Every entry is a short prefix, never a 64-hex digest or key.
  for (const entry of KNOWN_TEST_KEYS) assert.match(entry, /^[a-f0-9]{16}$/);
});

test("allowlisting matches by digest prefix, so a known key needs no literal in the set", () => {
  // The unknown key is not allowlisted...
  const line = `const wallet = privateKeyToAccount("${UNKNOWN}");`;
  assert.equal(scanLines([line]).length, 1);

  // ...until its digest is explicitly added. This proves the allowlist is by digest, not by stored key.
  const prefix = keyDigest(UNKNOWN);
  assert.match(prefix, /^[a-f0-9]{16}$/);
  assert.equal(KNOWN_TEST_KEYS.has(prefix), false);
  KNOWN_TEST_KEYS.add(prefix);
  try {
    assert.deepEqual(scanLines([line]), []);
  } finally {
    KNOWN_TEST_KEYS.delete(prefix);
  }
});

test("the old 64-hex-near-key-material rule still fires on snake_case", () => {
  const findings = scanLines([`const private_key = "${UNKNOWN}";`]);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /64-hex literal near key material/);
});

test("the CLI exits 1 on a staged unknown key and 0 on a non-key 64-hex value", () => {
  const root = mkdtempSync(join(tmpdir(), "secrets-check-"));
  try {
    const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git("init", "-q").status, 0);
    mkdirSync(join(root, "tests"), { recursive: true });
    const file = join(root, "tests", "key.test.ts");
    const run = () => spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" });

    writeFileSync(file, `const wallet = privateKeyToAccount("${UNKNOWN}");\n`);
    assert.equal(git("add", "tests/key.test.ts").status, 0);
    const bad = run();
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stderr, /privateKeyToAccount/);

    // A 64-hex value that is not key material (a transaction hash) must stay green.
    writeFileSync(file, `const txHash = "0x${"cd".repeat(32)}";\n`);
    assert.equal(git("add", "tests/key.test.ts").status, 0);
    const good = run();
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /nothing that looks like a credential/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

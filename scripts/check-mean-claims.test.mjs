#!/usr/bin/env node
/**
 * #2111 fixtures: the mean-claims guard passes the fixed chain-split code and price-index copy, and
 * still fails an unlabelled average over providers in either a code identifier or rendered copy.
 * The executable is the contract (exit 0 clean, 10 an unlabelled claim).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-mean-claims.mjs");
const FIXTURES = join(ROOT, "scripts/fixtures/mean-claims");

function run(args) {
  try {
    const out = execFileSync(process.execPath, [CHECK, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

const fixture = (name) => run(["--dir", join(FIXTURES, name)]);

test("the fixed chain-split ratio and price-index wording pass (exit 0)", () => {
  const result = fixture("clean");
  assert.equal(result.code, 0, result.out);
});

test("a local variable named average beside seller fails (exit 10)", () => {
  const result = fixture("average-code");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /scripts\/fixtures\/mean-claims\/average-code\/chain-split\.tsx:3/);
});

test("an unlabelled average beside host in rendered copy fails (exit 10)", () => {
  const result = fixture("average-copy");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /scripts\/fixtures\/mean-claims\/average-copy\/price-index\.tsx:3/);
});

test("an average with the median beside it passes (exit 0)", () => {
  const result = fixture("disclosed");
  assert.equal(result.code, 0, result.out);
});

test("the real tree passes", () => {
  const result = run([]);
  assert.equal(result.code, 0, result.out);
});

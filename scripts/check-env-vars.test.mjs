#!/usr/bin/env node
/**
 * Negative and positive tests for `scripts/check-env-vars.mjs` (#2016).
 *
 * The guard is about reading code rather than text. The two halves that matter:
 *
 *   - the buyer snippet from `seller-pay.ts` (fixture: `fixtures/env-vars/seller-pay-snippet.ts`)
 *     mentions `process.env.PAYER_PRIVATE_KEY` only inside template literals and must NOT be a read;
 *   - a real `process.env` read (fixture: `fixtures/env-vars/real-undocumented-read.ts`) must still
 *     be found, so a stripper that blanks everything cannot pass this file.
 *
 *   node --test scripts/check-env-vars.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { envReads, problemsFor, readNames, stripText } from "./check-env-vars.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(HERE, "fixtures", "env-vars", name), "utf8");

test("the seller-pay buyer snippet is text, not a read", () => {
  const source = fixture("seller-pay-snippet.ts");
  // The fixture really does contain the line that tripped CI.
  assert.match(source, /process\.env\.PAYER_PRIVATE_KEY/);
  assert.equal(envReads(source).has("PAYER_PRIVATE_KEY"), false);
});

test("the seller-pay fixture passes the whole check without a SECURITY.md entry", () => {
  const read = readNames([fixture("seller-pay-snippet.ts")]);
  assert.equal(read.has("PAYER_PRIVATE_KEY"), false);
  // Nothing documented goes stale because of a snippet: with an empty doc set there is
  // nothing to compare, and the only reachable set is the empty one.
  assert.deepEqual(problemsFor({ read, documented: new Set() }), []);
});

test("a real undocumented read still fails, naming the variable", () => {
  const read = readNames([fixture("real-undocumented-read.ts")]);
  assert.equal(read.has("PAYER_PRIVATE_KEY"), true);
  const problems = problemsFor({ read, documented: new Set() });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /read in code but not named .*PAYER_PRIVATE_KEY/);
});

test("a documented real read passes in both directions", () => {
  const read = readNames([fixture("real-undocumented-read.ts")]);
  assert.deepEqual(problemsFor({ read, documented: new Set(["PAYER_PRIVATE_KEY"]) }), []);
});

test("string, template and comment text is stripped; code is kept", () => {
  const source = [
    'const a = process.env.REAL_ONE;',
    'const b = "process.env.IN_A_STRING";',
    "const c = 'process.env.IN_SINGLE_QUOTES';",
    "const d = `process.env.IN_TEMPLATE and ${process.env.IN_HOLE}`;",
    "// process.env.IN_LINE_COMMENT",
    "/* process.env.IN_BLOCK_COMMENT */",
    'const e = env["REAL_TWO"];',
    'const F = "INDIRECT_NAME";',
    "const f = process.env[F];",
    'const g = (c.env as { CAST_NAME?: string }).CAST_NAME;',
  ].join("\n");
  const code = stripText(source);
  for (const gone of ["IN_A_STRING", "IN_SINGLE_QUOTES", "IN_TEMPLATE", "IN_LINE_COMMENT", "IN_BLOCK_COMMENT"]) {
    assert.equal(code.includes(gone), false, `${gone} should be blanked`);
  }
  assert.ok(code.includes("REAL_ONE"));
  // The bracket-literal name is itself a string, so it is blanked in the code text on purpose; what
  // must survive is the `env[...]` access around it, which is what makes it a real read.
  assert.ok(/env\[\s*\]/.test(code));
  const read = envReads(source);
  assert.deepEqual([...read].sort(), ["CAST_NAME", "INDIRECT_NAME", "IN_HOLE", "REAL_ONE", "REAL_TWO"]);
});

test("an escaped quote and a multi-line block comment do not leak code", () => {
  const source = [
    'const s = "a \\" process.env.HIDDEN_ONE";',
    "/*",
    " process.env.HIDDEN_TWO",
    "*/",
    "const real = process.env.VISIBLE_ONE;",
  ].join("\n");
  const read = envReads(source);
  assert.equal(read.has("HIDDEN_ONE"), false);
  assert.equal(read.has("HIDDEN_TWO"), false);
  assert.equal(read.has("VISIBLE_ONE"), true);
});

test("the real tree passes today", () => {
  // The check itself is the strongest test of the scanner, and it must be green on a clean
  // checkout: the snippet that broke lane/1311 is in apps/console and the access table covers
  // everything else. Spawned so the process exit code is the assertion.
  const script = join(HERE, "check-env-vars.mjs");
  const result = spawnSync(process.execPath, [script], { cwd: resolve(HERE, ".."), encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

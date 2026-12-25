/**
 * #1247 — the set-alignment guard must fail on the mismatch R363 measured, pass when the doc names the same
 * six, pass when it states which four it asserts and why the probe covers more, and refuse an unreadable doc
 * instead of reporting zero problems.
 *
 *   node --test bin/check-discovery-set.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  DISCOVERY_FILES,
  PROBE_FILE_SET,
  compareDiscoverySets,
  explainsProbeSuperset,
  parseAssertedSet,
} from "./check-discovery-set.mjs";

const CHECK = new URL("./check-discovery-set.mjs", import.meta.url).pathname;

const SIX_TABLE = [
  "| File | Notes |",
  "| --- | --- |",
  "| `/llms.txt` | prose |",
  "| `/sitemap.xml` | pages |",
  "| `/.well-known/x402` | x402 |",
  "| `/openapi.json` | API |",
  "| `/.well-known/mcp.json` | MCP card |",
  "| `/.well-known/agent-registration.json` | registration |",
  "",
  "**Not in the set:** `/.well-known/paystage-receipt-key.json`, `/.well-known/security.txt`.",
].join("\n");

const FOUR_TABLE = [
  "| File | The source that names it |",
  "| --- | --- |",
  "| `/.well-known/paystage.json` | agent manifest |",
  "| `/.well-known/x402` | compatibility document |",
  "| `/.well-known/mcp.json` | MCP server card |",
  "| `/.well-known/agent-registration.json` | standards completeness |",
  "",
  "**Not in the set, named so nothing is dropped silently:**",
  "- `/.well-known/paystage-receipt-key.json` — a JWKS.",
  "- `/.well-known/security.txt` — a security-contact convention.",
].join("\n");

test("the probe covers exactly the six files the row names", () => {
  assert.deepEqual(
    PROBE_FILE_SET,
    [
      "/llms.txt",
      "/sitemap.xml",
      "/.well-known/x402",
      "/openapi.json",
      "/.well-known/mcp.json",
      "/.well-known/agent-registration.json",
    ],
  );
  assert.equal(DISCOVERY_FILES.length, 6);
  for (const file of DISCOVERY_FILES) assert.ok(file.clientFamily, `${file.file} has a clientFamily`);
});

test("the table parser reads only the asserted table and ignores excluded paths in prose", () => {
  assert.deepEqual(parseAssertedSet(FOUR_TABLE), [
    "/.well-known/paystage.json",
    "/.well-known/x402",
    "/.well-known/mcp.json",
    "/.well-known/agent-registration.json",
  ]);
  assert.deepEqual(parseAssertedSet(SIX_TABLE), PROBE_FILE_SET);
});

test("R363's mismatch is red without the explanatory sentence", () => {
  const result = compareDiscoverySets({ asserted: parseAssertedSet(FOUR_TABLE), markdown: FOUR_TABLE });
  assert.equal(result.ok, false);
  assert.equal(result.explained, false);
  assert.deepEqual(result.missingFromAsserted, ["/llms.txt", "/sitemap.xml", "/openapi.json"]);
  assert.deepEqual(result.extraInAsserted, ["/.well-known/paystage.json"]);
  assert.match(result.detail, /diverge without the sentence/);
});

test("a sentence stating the asserted four and why the probe covers more turns divergence green", () => {
  const sentence =
    "\n\n**Set note (#1247):** this page asserts the four files our two hosts declare; the probe covers six — " +
    "`llms.txt`, `sitemap.xml` and `/openapi.json` are general crawler conventions rather than PayStage-only declarations — " +
    "because the MCP card and registration file were added to the probe while `paystage.json` is ours alone.\n";
  const doc = `${FOUR_TABLE}${sentence}`;
  assert.equal(explainsProbeSuperset(doc), true);
  const result = compareDiscoverySets({ asserted: parseAssertedSet(doc), markdown: doc });
  assert.equal(result.ok, true, result.detail);
  assert.equal(result.explained, true);
});

test("naming the same six in the doc is green without any special sentence", () => {
  const result = compareDiscoverySets({ asserted: parseAssertedSet(SIX_TABLE), markdown: SIX_TABLE });
  assert.equal(result.ok, true, result.detail);
  assert.equal(explainsProbeSuperset(SIX_TABLE), false);
});

test("CLI exits 1 on the divergent doc, 0 on the aligned doc, and 2 on a missing file", () => {
  const dir = mkdtempSync(join(tmpdir(), "discovery-set-"));
  const bad = join(dir, "bad.md");
  const good = join(dir, "good.md");
  writeFileSync(bad, FOUR_TABLE);
  writeFileSync(good, SIX_TABLE);

  const badRun = spawnSync(process.execPath, [CHECK, "--asserted", bad], { encoding: "utf8" });
  assert.equal(badRun.status, 1, badRun.stdout + badRun.stderr);
  assert.match(badRun.stderr, /diverge without the sentence/);
  assert.match(badRun.stderr, /in the probe, not asserted: \/llms\.txt, \/sitemap\.xml, \/openapi\.json/);
  assert.match(badRun.stderr, /asserted, not in the probe: \/\.well-known\/paystage\.json/);

  const goodRun = spawnSync(process.execPath, [CHECK, "--asserted", good], { encoding: "utf8" });
  assert.equal(goodRun.status, 0, goodRun.stdout + goodRun.stderr);
  assert.match(goodRun.stdout, /sets match \(6 files\)/);

  const missingRun = spawnSync(process.execPath, [CHECK, "--asserted", join(dir, "missing.md")], { encoding: "utf8" });
  assert.equal(missingRun.status, 2);
  assert.match(missingRun.stderr, /cannot read the asserted discovery doc/);
});

test("a doc with no parseable File table exits 2 rather than passing", () => {
  const dir = mkdtempSync(join(tmpdir(), "discovery-set-empty-"));
  const path = join(dir, "empty.md");
  writeFileSync(path, "# No table here\n\nThere are some files.\n");
  const run = spawnSync(process.execPath, [CHECK, "--asserted", path], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no asserted File table could be parsed/);
});

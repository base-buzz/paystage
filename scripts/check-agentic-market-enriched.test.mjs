#!/usr/bin/env node
/**
 * Negative fixture for `check-agentic-market-enriched.mjs` (#1914).
 *
 * The guard is only real if it can fail. These cases start from the committed capture and copy, prove the good
 * state passes, then break one label at a time: an enriched-only row claiming curation, a curated row claiming
 * enrichment, a count in the data or the copy, and the "not the Bazaar curated list" disclaimer.
 *
 * The CLI half copies the four inputs to a temp root and runs the script end to end, so an unreadable or missing
 * file stays a red exit rather than a skip.
 *
 *   node --test scripts/check-agentic-market-enriched.test.mjs
 *
 * Offline, no dependencies beyond Node.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateAgenticMarketEnriched } from "./check-agentic-market-enriched.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-agentic-market-enriched.mjs");
const FILES = [
  "apps/console/src/lib/agentic-market-enriched.generated.json",
  "apps/console/src/lib/agentic-market-enriched.ts",
  "apps/console/src/components/AgenticMarketEnrichedPanel.tsx",
  "apps/console/src/app/directory/page.tsx",
];

function freshInputs() {
  const read = (relative) => readFileSync(join(ROOT, relative), "utf8");
  return {
    data: JSON.parse(read(FILES[0])),
    moduleSource: read(FILES[1]),
    panelSource: read(FILES[2]),
    pageSource: read(FILES[3]),
  };
}

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), "agentic-market-enriched-"));
  for (const relative of FILES) {
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    cpSync(join(ROOT, relative), join(root, relative));
  }
  return root;
}

const runCli = (root) =>
  spawnSync(process.execPath, [CHECK, "--root", root], { encoding: "utf8" });

test("#1914 the committed data and copy agree on every flag, count and disclaimer", () => {
  const result = evaluateAgenticMarketEnriched(freshInputs());
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.derived.curatedHosts, 14);
  assert.equal(result.derived.curatedEnriched, 8);
  assert.equal(result.derived.curatedNotEnriched, 6);
  assert.equal(result.derived.marketOnlyEnriched, 4);
});

test("#1914 stableenrich.dev is curated-but-not-enriched", () => {
  const result = evaluateAgenticMarketEnriched(freshInputs());
  assert.deepEqual(result.problems, []);
  const inputs = freshInputs();
  const row = inputs.data.curatedHosts.find((candidate) => candidate.host === "stableenrich.dev");
  assert.equal(row.curated, true);
  assert.equal(row.enriched, false);
});

test("#1914 an enriched-only host labelled curated fails", () => {
  const inputs = freshInputs();
  const row = inputs.data.marketOnlyEnriched.find((candidate) => candidate.host === "paysponge.com");
  row.curated = true;
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes('paysponge.com') && problem.includes("curated")));
});

test("#1914 a curated host labelled enriched fails", () => {
  const inputs = freshInputs();
  const row = inputs.data.curatedHosts.find((candidate) => candidate.host === "stableenrich.dev");
  row.enriched = true;
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("stableenrich.dev") && problem.includes("enriched")));
});

test("#1914 a count mismatch in the data fails", () => {
  const inputs = freshInputs();
  inputs.data.counts.curatedEnriched = 7;
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("counts.curatedEnriched") && problem.includes("7")));
});

test("#1914 a count mismatch in the copy fails", () => {
  const inputs = freshInputs();
  inputs.moduleSource = inputs.moduleSource.replace("8 of 14 curated hosts", "7 of 14 curated hosts");
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("disclaimer copy disagrees with the data")));
});

test("#1914 removing the disclaimer from the copy fails", () => {
  const inputs = freshInputs();
  inputs.moduleSource = inputs.moduleSource.replaceAll("not the Bazaar curated list", "the Bazaar curated list");
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("not the Bazaar curated list")));
});

test("#1914 removing the disclaimer from the panel fails", () => {
  const inputs = freshInputs();
  inputs.panelSource = inputs.panelSource.replace("<p data-figure=\"agentic-market.enriched.disclosure\">{ENRICHED_DISCLOSURE}</p>", "");
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("does not render the ENRICHED_DISCLOSURE")));
});

test("#1914 the panel must keep the snapshot and the counts", () => {
  const inputs = freshInputs();
  inputs.panelSource = inputs.panelSource.replace(/Snapshot, not a live walk:/, "Live:");
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("snapshot, not a live walk")));
});

test("#1914 copy that says enriched is the curated list fails", () => {
  const inputs = freshInputs();
  inputs.panelSource += "\nenriched is the curated list.\n";
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("equates enrichment with curation")));
});

test("#1914 the directory page must render the panel", () => {
  const inputs = freshInputs();
  inputs.pageSource = inputs.pageSource.replace("<AgenticMarketEnrichedPanel />", "");
  const result = evaluateAgenticMarketEnriched(inputs);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.includes("does not render it")));
});

test("#1914 CLI: the good fixture exits 0", () => {
  const root = fixtureRoot();
  try {
    const result = runCli(root);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /8 of 14 curated hosts enriched, 6 not/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("#1914 CLI: a doctored curated row exits 1 and names the host", () => {
  const root = fixtureRoot();
  try {
    const path = join(root, FILES[0]);
    const data = JSON.parse(readFileSync(path, "utf8"));
    data.curatedHosts.find((row) => row.host === "stableenrich.dev").enriched = true;
    writeFileSync(path, JSON.stringify(data, null, 2));
    const result = runCli(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /stableenrich\.dev/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("#1914 CLI: a missing input exits 2, not 0", () => {
  const root = fixtureRoot();
  try {
    rmSync(join(root, FILES[1]));
    const result = runCli(root);
    assert.equal(result.status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

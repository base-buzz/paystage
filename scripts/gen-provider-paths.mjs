#!/usr/bin/env node
/**
 * Derive the committed provider-path record from the R127 capture (#778).
 *
 * The capture (`scripts/fixtures/r127-provider-paths.json`) holds the raw page path lists, each probed
 * path's HTTP status, and the 402 challenge amount where one answered. This script derives the record the
 * price index reads — every provider with its path list, the stored `cheapestUsd` beside the re-derived
 * challenge amount, and liveness from the path answering — and re-derives every count rather than typing it.
 *
 *   node scripts/gen-provider-paths.mjs           # write
 *   node scripts/gen-provider-paths.mjs --check   # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 refused or out of step · 2 the fixture is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditProviderPaths, deriveProviderPaths } from "./lib/provider-paths.mjs";
import { renderProvenArtefact, writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = join(ROOT, "scripts/fixtures/r127-provider-paths.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-paths.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(SAMPLE)) fail(2, `provider-paths: no capture at ${SAMPLE} — run scripts/capture-provider-paths.mjs`);

let sample;
try {
  sample = JSON.parse(readFileSync(SAMPLE, "utf8"));
} catch (error) {
  fail(2, `provider-paths: ${SAMPLE} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
}
if (sample?.id !== "r127") fail(2, `provider-paths: the capture is "${sample?.id}", not the R127 capture`);

const derived = deriveProviderPaths(sample);
const problems = auditProviderPaths(derived);
if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`provider-paths: ${problem}`);
  fail(1, `provider-paths: refusing to write ${problems.length} unsupported row(s)`);
}
if (derived.population.pathsRead === 0) fail(1, "provider-paths: the capture read no path — an empty list is not a path list");

/**
 * #745: the record carries the capture's own proof beside its fields. `sourceTotal` is the provider sample
 * the capture set out to read; `fetched` is how many pages it actually called, including 404s and errors,
 * so a short capture is visible rather than reconciling itself.
 */
const proof = {
  at: derived.sampledOn,
  sourceTotal: sample.providers.length,
  fetched: sample.providers.filter((provider) => provider.pageStatus !== null || provider.pageError !== null).length,
  label: "provider-paths",
};
const text = renderProvenArtefact({ payload: derived, ...proof });

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `provider-paths: ${OUT} is missing — run node scripts/gen-provider-paths.mjs`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(1, "provider-paths: the committed record is out of step with the R127 capture — run node scripts/gen-provider-paths.mjs");
  }
  console.log(
    `provider-paths: in step — ${derived.population.providersSampled} pages, ${derived.population.pathsRead} paths read, ` +
      `${derived.population.challenges402} 402s, ${derived.population.storedCheapestMatched} stored prices matched, ` +
      `${derived.population.pathAnswered} paths answered`,
  );
} else {
  writeProvenArtefact({ path: OUT, payload: derived, ...proof });
  console.log(
    `provider-paths: wrote ${OUT} — ${derived.population.providersSampled} pages, ${derived.population.pathsRead} paths, ` +
      `${derived.population.pathsProbed} probed, ${derived.population.storedCheapestMatched}/${derived.population.providersSampled} stored prices matched`,
  );
}

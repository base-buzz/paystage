#!/usr/bin/env node
/**
 * The guard for #778 / R127: a provider record's path list comes from its page URL, a price is re-derived
 * from the 402 at a listed path, and liveness is decided by the path answering — never by the root.
 *
 * Read-only, offline, committed bytes only. It refuses the record when:
 *
 *   1. the R127 capture is missing, not the R127 capture, or is undated;
 *   2. any provider's full path list does not re-derive, or the old `endpointCount` is not kept beside it;
 *   3. a probed path's state is not what its status pair derives — a 404 on a live host is `stale-path`,
 *      a 404 on a 404 root is `dead-host`, and `live` requires the path itself to answer;
 *   4. a provider is called live when no listed path answered, or its stored `cheapestUsd` challenge does
 *      not re-derive from the observed 402 amounts;
 *   5. the committed record is out of step with the capture;
 *   6. the page and the JSON route do not read the record through the typed module.
 *
 *   node scripts/check-provider-paths.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * The live page read is `scripts/capture-provider-paths.mjs`; CI never runs it, because another party's
 * host can go down and a red build on that is a gate people learn to bypass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditProviderPaths, deriveProviderPaths } from "./lib/provider-paths.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  sample: join(ROOT, "scripts/fixtures/r127-provider-paths.json"),
  generated: join(ROOT, "apps/console/src/lib/provider-paths.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-paths.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  route: join(ROOT, "apps/console/src/app/api/provider-resources/route.ts"),
};

const problems = [];
const fail = (message) => problems.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};

let sample = null;
try {
  sample = JSON.parse(read(FILES.sample, "the R127 capture"));
} catch (error) {
  console.error(`provider-paths: the R127 capture is not JSON — ${error.message}`);
  process.exit(2);
}

let committed = null;
try {
  committed = JSON.parse(read(FILES.generated, "the committed provider-path record"));
} catch (error) {
  console.error(`provider-paths: the committed record is not JSON — ${error.message}`);
  process.exit(2);
}

if (sample.id !== "r127") fail(`the capture is "${sample.id}", not the R127 capture`);
if (sample.sampledOn !== "2026-12-05") fail(`the capture date is "${sample.sampledOn}", expected 2026-12-05`);
if (!Array.isArray(sample.providers) || sample.providers.length === 0) fail("the capture has no provider rows");
if (sample.providers?.length < 30) fail(`the capture sampled ${sample.providers?.length} pages, R127's sample is 30`);

/** 2–4. Re-derive everything from the capture bytes. */
const expected = deriveProviderPaths(sample);
for (const problem of auditProviderPaths(committed)) fail(problem);
for (const [key, value] of Object.entries(expected.population)) {
  if (committed.population?.[key] !== value) fail(`the committed population.${key} is ${committed.population?.[key]}, the capture derives ${value}`);
}

/** 5. The committed record must be exactly what the capture derives. */
const { at: _at, sourceTotal: _sourceTotal, fetched: _fetched, complete: _complete, ...committedBody } = committed;
const expectedBody = expected;
if (JSON.stringify(committedBody) !== JSON.stringify(expectedBody)) fail("the committed record is out of step with the capture — run node scripts/gen-provider-paths.mjs");

/** The three done-when properties must actually be present, not merely well-formed. */
if (!(expected.population.pathsRead > 0)) fail("no path was read from a page URL");
if (!(expected.population.challenges402 > 0)) fail("no price was re-derived from a 402 at a listed path");
if (!(expected.population.pathAnswered > 0)) fail("no listed path answered, so the answer state is unproven");
for (const provider of expected.providers) {
  if (provider.pathCount > 0 && provider.endpointCount === null) fail(`${provider.host}: the old endpoints count was not kept beside the path list`);
  const answeredFromPath = provider.paths.some((path) => path.state === "live" && Number.isInteger(path.probe?.pathStatus) && path.probe?.pathStatus !== 404);
  const expectedAnswer = provider.paths.length === 0 ? "unchecked" : answeredFromPath ? "answered" : "not-answered";
  if (provider.answerState !== expectedAnswer) fail(`${provider.host}: answerState is ${provider.answerState}, but the listed paths derive ${expectedAnswer}`);
  /** #777: a provider record must carry a path read from its page URL, with the read date. */
  if (provider.paths.length > 0) {
    if (typeof provider.path !== "string" || provider.path === "") fail(`${provider.host}: no resource path carried from the page URL`);
    if (typeof provider.pathUrl !== "string" || !/^https:\/\//.test(provider.pathUrl)) fail(`${provider.host}: no resource URL carried from the page URL`);
  } else if (!provider.pageError) {
    fail(`${provider.host}: no listed path and no recorded page failure`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(provider.pathReadOn))) fail(`${provider.host}: no read date beside the resource path`);
  if (answeredFromPath && !/^\d{4}-\d{2}-\d{2}$/.test(String(provider.answeredOn))) fail(`${provider.host}: an answered record has no answeredOn date`);
}

/** 6. The page and the route read the one artefact through the typed module. */
const page = read(FILES.page, "the price-index page");
const lib = read(FILES.lib, "the provider-path module");
const route = read(FILES.route, "the provider-resources route");
if (page && !/providerPathsSentence\(\)/.test(page)) fail("the price-index page does not render the path-list sentence");
if (page && !/data-provider-paths/.test(page)) fail("the path-list sentence has no marker a test can find");
if (lib && !/provider-paths\.generated\.json/.test(lib)) fail("the typed module does not import the committed record");
if (lib && !/providerPathsSentence/.test(lib)) fail("the typed module has no path-list sentence");
if (route && !/PROVIDER_PATHS/.test(route)) fail("the JSON route does not serve the path record");

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`provider-paths: ${problem}`);
  console.error(`provider-paths: ${problems.length} problem(s) — a path list, a re-derived price or a liveness claim is unsupported`);
  process.exit(1);
}
console.log(
  `provider-paths: ${expected.population.providersSampled} page URLs, ${expected.population.pathsRead} paths read, ` +
    `${expected.population.challenges402} 402s re-derived (${expected.population.storedCheapestMatched} stored prices matched, ` +
    `${expected.population.storedCheapestMismatched} differed, ${expected.population.storedCheapestNoChallenge} no 402); ` +
    `answers by path: ${expected.population.pathAnswered} answered / ${expected.population.pathStale} stale / ${expected.population.pathDead} dead`,
);

#!/usr/bin/env node
/**
 * The guard for #795 / R137: a host's visit is a three-state fact, never one boolean.
 *
 * Read-only, offline, committed bytes only. It refuses the record when:
 *
 *   1. the R137 capture is missing, not R137, or undated;
 *   2. a priced host has no visit state, or a state outside confirmed / visited-unpriced / never-visited;
 *   3. a visited host has no last status, or its status has no date — a bare boolean carrying a visit
 *      and a verdict is the defect the row was filed for;
 *   4. a confirmed host has neither a priced 402 nor a readable observatory challenge;
 *   5. a never-visited host gives a reason other than "no listed path" — a failed probe is a visit and
 *      must not be laundered back into "never visited";
 *   6. a host with a listed path was left unprobed, or a probe called the root instead of the path;
 *   7. the counts do not close, or re-derive differently from the two captures;
 *   8. the page or the typed module stops reading the record, or the published copy starts saying a
 *      host is "live" / collapsing the three states into one.
 *
 *   node scripts/check-host-visits.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * The capture command is `scripts/capture-host-visits.mjs`; CI never runs it, because another party's
 * host can change and a red build on that is a gate people learn to bypass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VISIT_STATES, auditProviderVisits, deriveProviderVisits } from "./lib/host-visits.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  capture: join(ROOT, "scripts/fixtures/r137-host-visits.json"),
  listings: join(ROOT, "apps/console/src/lib/listings.generated.json"),
  generated: join(ROOT, "apps/console/src/lib/provider-visits.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/priced-hosts.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  table: join(ROOT, "apps/console/src/components/PricedHostsTable.tsx"),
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
const readJson = (path, label) => {
  const text = read(path, label);
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(`host-visits: ${label} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
};

const capture = readJson(FILES.capture, "the R137 capture");
const listings = readJson(FILES.listings, "the listings capture");
const committed = readJson(FILES.generated, "the committed visit record");
if (!capture || !listings || !committed) {
  for (const problem of problems) console.error(`host-visits: ${problem}`);
  process.exit(2);
}

if (capture.id !== "r137") fail(`the capture is "${capture.id}", not the R137 capture`);
if (!Array.isArray(capture.targets) || capture.targets.length === 0) fail("the capture has no targets");
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(capture.sampledOn))) fail(`the capture date is "${capture.sampledOn}", expected YYYY-MM-DD`);

/** 2–7. Re-derive every state, status and count from the two captures. */
const expected = deriveProviderVisits({ capture, listings });
for (const problem of auditProviderVisits(committed, capture, listings)) fail(problem);

/** The record must be exactly what the captures derive, proof fields aside. */
const { at: _at, sourceTotal: _sourceTotal, fetched: _fetched, complete: _complete, reason: _reason, ...committedBody } = committed;
if (JSON.stringify(committedBody) !== JSON.stringify(expected)) {
  fail("the committed record is out of step with the R137 capture — run node scripts/gen-host-visits.mjs");
}
if (committed.complete !== (committed.fetched === committed.sourceTotal)) {
  fail("the record's complete flag does not equal fetched === sourceTotal");
}
if (committed.complete === false && !(typeof committed.reason === "string" && committed.reason.trim().length >= 12)) {
  fail("a short capture is stored without a written reason");
}
if (committed.sourceTotal !== capture.targets.length) fail(`sourceTotal is ${committed.sourceTotal}, the capture has ${capture.targets.length} targets`);
const called = capture.targets.filter((target) => target.probe !== null).length;
if (committed.fetched !== called) fail(`fetched is ${committed.fetched}, the capture called ${called} hosts`);

/** 1. Every priced host has exactly one of the three states. */
for (const provider of expected.providers) {
  if (!VISIT_STATES.includes(provider.visitState)) {
    fail(`${provider.host}: "${provider.visitState}" is not one of ${VISIT_STATES.join(" / ")}`);
  }
  if (provider.origin !== "probe" && provider.visitState === "never-visited" && !provider.neverVisitedReason) {
    fail(`${provider.host}: never-visited without a reason`);
  }
  /** 3. The last status is stored, dated, and names the URL a probe called. */
  if (provider.visitState !== "never-visited") {
    if (!provider.lastStatus) fail(`${provider.host}: "${provider.visitState}" has no last status`);
    else if (!/^\d{4}-\d{2}-\d{2}/.test(String(provider.lastStatus.date))) {
      fail(`${provider.host}: the last status has no date`);
    }
  }
  if (provider.origin === "probe") {
    if (!provider.lastStatus?.url) fail(`${provider.host}: a probe recorded no URL`);
    /** A listed path may itself be `/`; what is refused is calling it *instead of* the recorded path. */
    else if (provider.listedPath && new URL(provider.lastStatus.url).pathname !== new URL(provider.listedPath).pathname) {
      fail(`${provider.host}: the probe called a different path than the record lists`);
    }
  }
  /** 4. A confirmed row must carry the priced 402 or the observatory's readable challenge, not a guess. */
  if (provider.visitState === "confirmed") {
    const priced = provider.lastStatus?.kind === "priced-402";
    const observable = /^valid x402/i.test(String(provider.observatoryVerifiedBy));
    if (!priced && !observable) fail(`${provider.host}: confirmed without a priced 402 or a readable observatory challenge`);
  }
  /** 5. A failed probe is a visit: it may never leave the row looking never-visited. */
  if (provider.visitState === "never-visited" && provider.lastStatus) {
    fail(`${provider.host}: never-visited carries a last status — a failed probe is still a visit`);
  }
}

/** 6. Every capture target with a listed path must carry a probe; no target may be silently skipped. */
for (const target of capture.targets) {
  const provider = expected.providers.find((row) => row.host === target.host);
  if (!provider) fail(`${target.host}: a capture target is absent from the record`);
  if (target.listedPath && !target.probe) fail(`${target.host}: a listed path was resolved but never called`);
  if (target.probe && target.listedPath && target.probe.url !== target.listedPath.url) {
    fail(`${target.host}: the probe called ${target.probe.url}, not the listed ${target.listedPath.url}`);
  }
  if (!target.listedPath && !target.probe && provider?.neverVisitedReason === null) {
    fail(`${target.host}: no listed path but no never-visited reason`);
  }
}

/** 7. The three counts close, and the probe summary re-derives from the raw statuses. */
const total = expected.population.confirmed + expected.population.visitedUnpriced + expected.population.neverVisited;
if (total !== expected.population.priced) fail(`${total} state counts do not close against ${expected.population.priced} priced hosts`);
if (committed.population && JSON.stringify(committed.population) !== JSON.stringify(expected.population)) {
  fail("the committed population does not re-derive from the two captures");
}

/** 8. The page and the module read the one artefact through the typed module. */
const lib = read(FILES.lib, "the priced-host module");
const page = read(FILES.page, "the price-index page");
const table = read(FILES.table, "the priced-host table");
if (lib && !/provider-visits\.generated\.json/.test(lib)) fail("the typed module does not import the committed visit record");
if (lib && !/VISIT_STATES/.test(lib)) fail("the typed module does not name the three visit states");
if (table && !/data-visit-state/.test(table)) fail("the table rows carry no data-visit-state a test can count");
if (page && !/providerVisitCopyProblems|coverageSentence/.test(page)) fail("the price page does not use the visit copy guard");

/**
 * The copy guard's textual half: the old collapsed sentence and a bare "live host" are refused in the
 * committed page/module source. The behavioural half lives in `apps/console/tests/provider-visits.test.ts`
 * (a fixture host in each state renders, a collapsing sentence fails).
 */
const SOURCE_COLLAPSE = [
  /\bhosts?\s+(?:are|were|is|was)\s+live\b/i,
  /\blive\s+hosts?\b/i,
  /\d[\d,]*\s+live\b/i,
  /\d[\d,]*\s+(?:[a-z-]+\s+){0,3}answered\b[^.]{0,40}\bdid\s+not\b/i,
];
for (const [label, text] of [
  ["the priced-host module", lib],
  ["the price page", page],
]) {
  for (const pattern of SOURCE_COLLAPSE) {
    if (pattern.test(text)) fail(`${label} still collapses the three states (${pattern})`);
  }
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`host-visits: ${problem}`);
  console.error(`host-visits: ${problems.length} problem(s) — a visit state, a last status or a count is unsupported`);
  process.exit(1);
}
const p = expected.population;
console.log(
  `host-visits: ${p.priced} priced hosts — ${p.confirmed} confirmed / ${p.visitedUnpriced} visited-unpriced / ` +
    `${p.neverVisited} never-visited; ${p.probesAttempted} probes: ${p.answered402} answered 402 (${p.answeredPriced} priced), ` +
    `${p.answeredOther} answered unpriced, ${p.errors} errors (${JSON.stringify(p.byErrorKind)})`,
);

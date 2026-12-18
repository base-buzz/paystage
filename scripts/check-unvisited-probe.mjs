#!/usr/bin/env node
/**
 * The guard for #796: the three coverage numbers re-derive from the per-host artefact, close to the
 * host count, and no host sits in two buckets.
 *
 * Read-only and offline. It refuses the change when:
 *
 *   1. the artefact's population is not the priced hosts with a listed path re-derived from the
 *      committed listings and provider record;
 *   2. a host appears twice, is missing, or is outside that population;
 *   3. `priced + sampled-reachable + checked-not-reachable !== hostCount`;
 *   4. a `sampled-reachable` row did not answer 402 on the artefact's probe date;
 *   5. a never-checked host has no probe record, or a failed probe lost its status;
 *   6. the price page does not render the three numbers from this artefact.
 *
 *   node scripts/check-unvisited-probe.mjs   # exit 0 clean · 1 unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  listings: join(ROOT, "apps/console/src/lib/listings.generated.json"),
  providers: join(ROOT, "apps/console/src/lib/provider-resources.generated.json"),
  artefact: join(ROOT, "apps/console/src/lib/unvisited-probe.generated.json"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  module: join(ROOT, "apps/console/src/lib/unvisited-probe.ts"),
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
const json = (path, label) => {
  try {
    return JSON.parse(read(path, label));
  } catch (error) {
    console.error(`unvisited-probe: ${label} is not JSON — ${error.message}`);
    process.exit(2);
  }
};

const listings = json(FILES.listings, "the listings capture");
const providers = json(FILES.providers, "the provider record");
const artefact = json(FILES.artefact, "the committed unvisited probe");
const page = read(FILES.page, "the price-index page");
const moduleText = read(FILES.module, "the unvisited-probe module");

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
const priceOf = (row) => (isNumber(row.cheapestUsd) ? row.cheapestUsd : isNumber(row.minPriceUsd) ? row.minPriceUsd : null);
const pathOf = (url) => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return null;
  }
};

/** 1. Re-derive the population from the same two committed inputs the probe script reads. */
const providerByHost = new Map((providers.providers ?? []).filter((p) => p && typeof p.host === "string").map((p) => [p.host, p]));
const priced = (listings.listings ?? []).filter((row) => priceOf(row) !== null);
const pricedWithPath = priced.filter((row) => {
  const url = providerByHost.get(row.host)?.url;
  return typeof url === "string" && pathOf(url) !== null;
});
const neverChecked = pricedWithPath.filter((row) => !isDate(row.checkedAt));
const expectedHosts = new Set(pricedWithPath.map((row) => row.host));

const rows = Array.isArray(artefact.rows) ? artefact.rows : [];
if (rows.length !== pricedWithPath.length) {
  fail(`the artefact has ${rows.length} rows, the capture holds ${pricedWithPath.length} priced hosts with a listed path`);
}

/** 2. One row per host: no duplicate, no missing, no stranger. */
const seen = new Set();
for (const row of rows) {
  if (typeof row?.host !== "string" || row.host === "") {
    fail("a row carries no host");
    continue;
  }
  if (seen.has(row.host)) fail(`${row.host} appears more than once — a host cannot sit in two buckets`);
  seen.add(row.host);
  if (!expectedHosts.has(row.host)) fail(`${row.host} is not a priced host with a listed path`);
}
for (const host of expectedHosts) {
  if (!seen.has(host)) fail(`${host} is missing from the artefact — a host may not be dropped`);
}

/** 3. Three buckets, re-derived, closing to the host count. */
const BUCKETS = ["priced", "sampled-reachable", "checked-not-reachable"];
const counts = Object.fromEntries(BUCKETS.map((bucket) => [bucket, 0]));
for (const row of rows) {
  if (!BUCKETS.includes(row?.bucket)) {
    fail(`${row?.host ?? "a row"} has bucket "${row?.bucket}", not one of ${BUCKETS.join(" / ")}`);
    continue;
  }
  counts[row.bucket] += 1;
}
const hostCount = rows.length;
if (counts.priced + counts["sampled-reachable"] + counts["checked-not-reachable"] !== hostCount) {
  fail(`the three buckets sum to ${counts.priced + counts["sampled-reachable"] + counts["checked-not-reachable"]}, not the ${hostCount} host count`);
}
const stated = artefact?.coverage ?? {};
if (stated.priced !== counts.priced) fail(`the artefact states ${stated.priced} priced, its rows hold ${counts.priced}`);
if (stated.sampledReachable !== counts["sampled-reachable"]) {
  fail(`the artefact states ${stated.sampledReachable} sampled-reachable, its rows hold ${counts["sampled-reachable"]}`);
}
if (stated.checkedNotReachable !== counts["checked-not-reachable"]) {
  fail(`the artefact states ${stated.checkedNotReachable} checked-not-reachable, its rows hold ${counts["checked-not-reachable"]}`);
}
if (stated.total !== hostCount) fail(`the artefact states ${stated.total} hosts, its rows hold ${hostCount}`);
if (stated.closes !== true) fail("the artefact does not say its three buckets close");
if (artefact?.population?.hostCount !== hostCount) fail(`the population host count ${artefact?.population?.hostCount} is not the row count ${hostCount}`);
if (!isDate(artefact?.probeDate)) fail("the artefact has no probe date");
const reprobe = artefact?.reprobe ?? null;
if (reprobe !== null) {
  if (!isDate(reprobe.on)) fail("the artefact's reprobe record has no `on` date");
  const reprobed = rows.filter((row) => row?.probe && row.probe.reprobedOn === reprobe.on);
  const answered = reprobed.filter((row) => Number.isInteger(row.probe.status)).length;
  const noAnswer = reprobed.length - answered;
  if (reprobe.rowsProbed !== reprobed.length || reprobe.answered !== answered || reprobe.noAnswer !== noAnswer) {
    fail(
      `the reprobe record says ${reprobe.rowsProbed}/${reprobe.answered}/${reprobe.noAnswer} probed/answered/no-answer, ` +
        `the rows carry ${reprobed.length}/${answered}/${noAnswer}`,
    );
  }
  const rate = reprobed.length === 0 ? 0 : answered / reprobed.length;
  if (typeof reprobe.answerRate !== "number" || Math.abs(reprobe.answerRate - rate) > 1e-12) {
    fail(`the reprobe answerRate ${String(reprobe.answerRate)} does not re-derive from ${answered}/${reprobed.length}`);
  }
}
const probeSummary = artefact?.probeSummary ?? {};
if (Object.hasOwn(probeSummary, "unreachable")) {
  fail("a bare `unreachable` count is refused — label it `noAnswer` with `noAnswerOn`");
}
if (probeSummary.noAnswerOn !== (reprobe?.on ?? artefact?.probeDate)) {
  fail(`probeSummary.noAnswerOn is ${String(probeSummary.noAnswerOn)}, expected ${String(reprobe?.on ?? artefact?.probeDate)}`);
}
if (probeSummary.noAnswerLabel !== `no answer on ${probeSummary.noAnswerOn}`) {
  fail(`probeSummary.noAnswerLabel is ${String(probeSummary.noAnswerLabel)}, expected "no answer on ${String(probeSummary.noAnswerOn)}"`);
}
const noAnswerRows = rows.filter((row) => row?.probe && row.probe.status === null).length;
if (probeSummary.noAnswer !== noAnswerRows) {
  fail(`probeSummary.noAnswer is ${String(probeSummary.noAnswer)}, the rows carry ${noAnswerRows} no-answer probes`);
}

/** 4–5. Every never-checked host has a probe, and its outcome is the bucket. */
const rowByHost = new Map(rows.map((row) => [row.host, row]));
for (const target of neverChecked) {
  const row = rowByHost.get(target.host);
  if (!row) continue;
  if (!row.probe || typeof row.probe !== "object") {
    fail(`${target.host} was never checked before this pass but carries no probe record — the unmeasured tail was dropped`);
    continue;
  }
  const reprobedThisDate = reprobe !== null && row.probe.reprobedOn === reprobe.on && row.probe.readOn === reprobe.on;
  if (row.probe.readOn !== artefact.probeDate && !reprobedThisDate) {
    fail(`${target.host} was probed on ${row.probe.readOn}, neither the stated probe date ${artefact.probeDate} nor the reprobe date ${reprobe?.on ?? "none"}`);
  }
  if (row.probe.status === 402) {
    if (row.bucket !== "sampled-reachable") fail(`${target.host} answered 402 but is bucketed ${row.bucket}`);
  } else if (row.bucket === "sampled-reachable") {
    fail(`${target.host} is sampled-reachable but its probe status is ${row.probe.status ?? row.probe.outcome}, not 402`);
  }
  if (!Number.isInteger(row.probe.attempts)) fail(`${target.host} has no attempt count on its probe`);
  if (!Number.isFinite(row.probe.bytes)) fail(`${target.host} has no byte count on its probe`);
  /* A failed probe keeps its status — null is allowed only with a named timeout/transport outcome. */
  if (row.probe.status === null && !["timeout", "fetch_failure"].includes(row.probe.outcome)) {
    fail(`${target.host} failed the probe without a status or a named outcome`);
  }
}
for (const row of rows) {
  if (row.bucket === "priced") {
    if (row.probe !== null) fail(`${row.host} is priced but carries a new probe — the buckets would overlap`);
    if (row.listingLive !== true || !isDate(row.listingCheckedOn)) fail(`${row.host} is priced without a dated live check`);
  }
  if (row.bucket === "checked-not-reachable" && row.probe === null && row.listingLive !== false) {
    fail(`${row.host} is checked-not-reachable with neither a probe nor a recorded not-live check`);
  }
}

/** 6. The page publishes all three numbers from this artefact, not one "live" percentage. */
if (!/from "@\/lib\/unvisited-probe"/.test(page)) fail("the page does not import the unvisited-probe module");
if (!/coverageNumbers\(\)/.test(page)) fail("the page does not render `coverageNumbers()`");
if (!/unvisitedCoverageSentence\(\)/.test(page)) fail("the page does not render `unvisitedCoverageSentence()`");
if (!/data-coverage-bucket=\{item\.bucket\}/.test(page)) fail("the page does not mark each rendered bucket with data-coverage-bucket");
for (const bucket of BUCKETS) {
  if (!moduleText.includes(`"${bucket}"`)) fail(`the coverage module does not name the "${bucket}" bucket`);
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 40)) console.error(`unvisited-probe: ${problem}`);
  if (problems.length > 40) console.error(`unvisited-probe: …and ${problems.length - 40} more`);
  process.exit(1);
}
console.log(
  `unvisited-probe: ${hostCount} priced hosts with a listed path = ${counts.priced} priced + ` +
    `${counts["sampled-reachable"]} sampled-reachable + ${counts["checked-not-reachable"]} checked-not-reachable; ` +
    `${neverChecked.length} never-checked hosts all carry a probe dated ${artefact.probeDate}` +
    (reprobe ? `; ${reprobe.rowsProbed} no-status rows re-probed on ${reprobe.on} (${reprobe.answered} answered)` : ""),
);

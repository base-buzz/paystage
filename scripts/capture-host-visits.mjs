#!/usr/bin/env node
/**
 * Probe the priced hosts that were never visited at a listed path (#795 / R137).
 *
 * R137: the observatory's `live` boolean was carrying a visit and a verdict at once. This capture
 * keeps the visit half honest — it calls **one listed path** for every priced host that has no
 * `checkedAt`, and records exactly what came back: the HTTP status, the 402 amount when one decoded,
 * and, when nothing answered, whether that was a timeout, a DNS failure, a TLS refusal or another
 * network fault. A 404 is a status and stays a status.
 *
 * The listed path comes from the committed provider record (`provider-resources.generated.json`). A
 * host the record could not resolve gets one attempt at its observatory page to read a path list; if
 * that page lists nothing — or there is no page — the host stays `never-visited` with the reason and is
 * **never** quietly called at its root. "Never visited" must survive as a state.
 *
 *   node scripts/capture-host-visits.mjs               # probe every unvisited priced host
 *   node scripts/capture-host-visits.mjs --limit 40     # a bounded run: an offset stride, never the first 40
 *   node scripts/capture-host-visits.mjs --dry          # probe and print the summary, write nothing
 *
 * 1,208 probes is a lot of traffic: concurrency is capped at 8, every request has an 8-second deadline,
 * at most one retry (for a timeout or a transport error — never for an HTTP answer), and the workers
 * pause between requests. This is a maintenance command, not a CI step; CI reads the committed fixture.
 *
 * Exit 0 wrote · 1 nothing was probed · 2 an input is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { amountsFromChallenge, parseEndpointPage } from "./lib/provider-paths.mjs";
import { sampleRows } from "./lib/api-sample.mjs";
import { classifyProbeFailure, isPricedRow } from "./lib/host-visits.mjs";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import {
  ARCHIVE_MARKER,
  DEFAULT_ARCHIVE_ROOT,
  archiveChallenge,
  assertProbeChallengesArchived,
  challengeArchivePointer,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "scripts/fixtures/r137-host-visits.json");
const PAGE_BASE = "https://logicnodes.io/observatory/p/";
const USER_AGENT = "paystage/1.0 (+https://paystage.xyz)";
const TIMEOUT_MS = 8_000;
const CONCURRENCY = 8;
const DELAY_MS = 120;
const ATTEMPTS = 2;

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const dry = args.includes("--dry");
/** `--retry-failed` re-probes only the hosts whose last attempt produced no HTTP answer. */
const retryFailed = args.includes("--retry-failed");
const limitRaw = flag("--limit");
const limit = limitRaw === undefined ? Infinity : Number(limitRaw);
if (limitRaw !== undefined && (!Number.isInteger(limit) || limit < 1)) {
  console.error("capture-host-visits: --limit must be a positive integer");
  process.exit(2);
}

function readJson(path, label) {
  if (!existsSync(path)) {
    console.error(`capture-host-visits: ${label} is missing at ${path}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`capture-host-visits: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const listings = readJson(LISTINGS, "the listings capture");
const providerRecord = readJson(PROVIDERS, "the provider record");
const readOn = new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const listedPathByHost = new Map();
for (const provider of providerRecord.providers ?? []) {
  if (typeof provider.url !== "string" || !/^https:\/\//.test(provider.url)) continue;
  if (listedPathByHost.has(provider.host)) continue;
  listedPathByHost.set(provider.host, {
    method: typeof provider.method === "string" && /^[A-Z]+$/.test(provider.method) ? provider.method : "GET",
    url: provider.url,
    path: new URL(provider.url).pathname,
    source: "provider-resource",
  });
}

/**
 * The priced hosts with no visit record: the population R137 found never checked.
 *
 * #918: `--limit` is an **offset stride over the full unvisited population**, never a prefix. The
 * population is sorted by host first so the order is stable and independent of any measurement, then
 * every ceil(len/limit)-th host is kept from offset 0. The old `slice(0, limit)` probed the
 * alphabetical head of the host space and called it a bounded run.
 */
const unvisited = (listings.listings ?? [])
  .filter(isPricedRow)
  .filter((row) => typeof row.checkedAt !== "string" || row.checkedAt === "")
  .map((row) => ({ host: String(row.host) }))
  .sort((a, b) => a.host.localeCompare(b.host));
const targets = sampleRows(unvisited, { n: Number.isFinite(limit) ? limit : unvisited.length, mode: "stride" });

if (targets.length === 0) {
  console.error("capture-host-visits: no priced host is unvisited — nothing to probe");
  process.exit(1);
}

/** Headers are a `Headers` object when fetch produced them; only the payment-required one is read. */
function headerOf(headers, name) {
  if (!headers || typeof headers.get !== "function") return null;
  return headers.get(name);
}

/**
 * Read a 402's amounts from the body, or from the base64 `payment-required` header x402 v2 uses when
 * the body is empty. A 402 with no readable amount stays unanswered-with-a-status, never "$0".
 */
function readChallenge(result) {
  let body = null;
  let source = "body";
  try {
    body = result.body ? JSON.parse(result.body) : null;
  } catch {
    body = null;
  }
  let amounts = amountsFromChallenge(body);
  if (amounts.length === 0) {
    const header = headerOf(result.headers, "payment-required") ?? headerOf(result.headers, "x-payment-required");
    if (header) {
      try {
        body = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
        amounts = amountsFromChallenge(body);
        if (amounts.length > 0) source = "payment-required-header";
      } catch {
        /* A malformed header is no amount; that is a finding, not a reason to guess. */
      }
    }
  }
  return { status: result.status, amountsMicroUsd: amounts, source: amounts.length > 0 ? source : null };
}

/**
 * One request, fully recorded. `okStatuses` accepts any HTTP status: a 404 or a 500 is an answer we
 * must keep, not a transport failure. Only timeouts and transport errors are retried (once).
 */
async function call(url, method = "GET") {
  return fetchRecorded(url, {
    method,
    headers:
      method === "POST"
        ? { "content-type": "application/json", "user-agent": USER_AGENT }
        : { "user-agent": USER_AGENT },
    body: method === "POST" ? "{}" : undefined,
    redirect: "follow",
    timeoutMs: TIMEOUT_MS,
    attempts: ATTEMPTS,
    retryDelayMs: 750,
    okStatuses: (status) => Number.isInteger(status) && status >= 100 && status <= 599,
    allowEmptyBody: true,
  });
}

/**
 * Resolve a listed path for a host the provider record does not hold: read its observatory page once
 * and take the first path the page lists. No path → the host stays never-visited; the root is never a
 * substitute for the listed resource.
 */
async function resolvePathFromPage(host) {
  const page = `${PAGE_BASE}${encodeURIComponent(host)}`;
  await sleep(DELAY_MS);
  const result = await call(page);
  const pageRecord = {
    url: page,
    status: result.status,
    outcome: result.outcome,
    error: result.error ?? null,
    readOn,
  };
  if (result.status !== 200) return { listedPath: null, page: pageRecord };
  const parsed = parseEndpointPage(result.body);
  const first = parsed.paths[0] ?? null;
  return {
    listedPath: first
      ? { method: first.method, url: first.url, path: first.path, source: "observatory-page" }
      : null,
    page: pageRecord,
  };
}

/** One target: resolve a path (if needed) and call it once. Everything is recorded, nothing thrown. */
async function probeTarget(target) {
  const host = target.host;
  let listedPath = listedPathByHost.get(host) ?? null;
  let page = null;
  if (!listedPath) {
    const resolved = await resolvePathFromPage(host);
    listedPath = resolved.listedPath;
    page = resolved.page;
  }
  if (!listedPath) {
    return { host, listedPath: null, page, probe: null };
  }
  await sleep(DELAY_MS);
  const readAt = new Date().toISOString();
  const result = await call(listedPath.url, listedPath.method);
  const challenge = result.status === 402 ? readChallenge(result) : null;
  /** #1200: every 402 challenge is archived verbatim; dry runs write nothing at all. */
  const challengeArchive =
    result.status === 402 && !dry
      ? challengeArchivePointer(
          archiveChallenge({
            root: DEFAULT_ARCHIVE_ROOT,
            host,
            url: listedPath.url,
            path: listedPath.path,
            method: listedPath.method,
            status: result.status,
            statusText: result.statusText,
            headers: result.headers,
            body: result.body,
            readAt,
            source: "capture-host-visits",
          }),
        )
      : null;
  const probe = {
    ...recordOf(result),
    method: listedPath.method,
    url: listedPath.url,
    path: listedPath.path,
    status: result.status,
    error: result.error ?? null,
    errorCode: result.errorCode ?? null,
    challenge,
    errorKind: classifyProbeFailure({ status: result.status, outcome: result.outcome, error: result.error, errorCode: result.errorCode }),
    readOn,
    readAt,
    challengeArchive,
  };
  return { host, listedPath, page, probe };
}

/**
 * A retry run leaves the answered rows untouched and replaces only the rows that never answered. The
 * merge happens on the previously committed fixture, so a DNS failure that has since resolved is
 * corrected without re-probing a thousand healthy hosts.
 */
const previous = retryFailed && existsSync(OUT) ? readJson(OUT, "the previous capture") : null;
let work = targets;
if (previous) {
  const failed = new Set(
    (previous.targets ?? [])
      /**
       * Retry a request that produced no HTTP answer, and a page read that was rate-limited: a 429 is
       * the instrument asking us to slow down, not a finding that the page has no paths.
       */
      .filter(
        (target) =>
          (target.probe && target.probe.status === null) ||
          (!target.listedPath && target.page && target.page.status === 429),
      )
      .map((target) => target.host),
  );
  work = targets.filter((target) => failed.has(target.host));
  if (work.length === 0) {
    console.error("capture-host-visits: no failed probe to retry — the capture is unchanged");
    process.exit(0);
  }
}

const results = new Array(work.length);
let next = 0;
let done = 0;
async function worker() {
  while (true) {
    const index = next;
    next += 1;
    if (index >= work.length) return;
    try {
      results[index] = await probeTarget(work[index]);
    } catch (error) {
      results[index] = {
        host: work[index].host,
        listedPath: null,
        page: null,
        probe: null,
        captureError: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
      };
    }
    done += 1;
    if (done % 50 === 0 || done === work.length) {
      console.error(`capture-host-visits: ${done}/${work.length} probed`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, work.length) }, () => worker()));

/** On a retry run, splice the re-probed rows into the previous capture; the rest keep their bytes. */
let finalTargets = results;
if (previous) {
  const replaced = new Map(results.map((row) => [row.host, row]));
  finalTargets = (previous.targets ?? []).map((target) => replaced.get(target.host) ?? target);
}

const captured = {
  schema: "paystage-host-visits-capture/v1",
  challengeArchive: ARCHIVE_MARKER,
  id: "r137",
  sampledOn: readOn,
  sampling: {
    mode: "stride",
    population: unvisited.length,
    selected: targets.length,
    sampled: targets.length < unvisited.length,
    note: "a bounded --limit run takes every ceil(population/limit)-th host from the host-sorted unvisited population, starting at offset 0 (#918); it never takes the first N",
  },
  source: {
    name: "R137 — the three visit states behind one live flag",
    listings: {
      source: "apps/console/src/lib/listings.generated.json",
      capturedOn: typeof listings.generatedAt === "string" ? listings.generatedAt.slice(0, 10) : null,
      note: "one row per host; the unvisited population is every priced row with no checkedAt",
    },
    providerRecord: {
      source: "apps/console/src/lib/provider-resources.generated.json",
      note: "the listed path each host answered, or the observatory page when the record had no path",
    },
    method:
      "one call at the first listed path the provider record carries (GET/POST as the record states), 8s deadline, at most one retry for a timeout or transport error; no retry for an HTTP answer. A host with no listed path is never called at its root.",
  },
  targets: finalTargets,
};

const probes = finalTargets.filter((row) => row.probe);
const byStatus = {};
const byErrorKind = {};
for (const row of probes) {
  if (Number.isInteger(row.probe.status)) {
    byStatus[String(row.probe.status)] = (byStatus[String(row.probe.status)] ?? 0) + 1;
  } else {
    byErrorKind[row.probe.errorKind] = (byErrorKind[row.probe.errorKind] ?? 0) + 1;
  }
}
const summary = {
  targets: finalTargets.length,
  probed: probes.length,
  noListedPath: finalTargets.filter((row) => !row.listedPath).length,
  byStatus,
  byErrorKind,
  priced402: probes.filter((row) => (row.probe.challenge?.amountsMicroUsd ?? []).length > 0).length,
};
console.log(JSON.stringify(summary, null, 2));

if (probes.length === 0) {
  console.error("capture-host-visits: nothing was probed — refusing to write an empty capture");
  process.exit(1);
}

const legacy402 = finalTargets.filter((row) => row.probe?.status === 402 && !row.probe.challengeArchive).length;
if (legacy402 > 0) {
  /** A --retry-failed run keeps earlier rows byte-for-byte; those rows predate the archive. */
  captured.challengeArchive = { ...ARCHIVE_MARKER, required: false, legacyRows: legacy402 };
}

if (!dry) {
  assertProbeChallengesArchived(
    results.filter((row) => row.probe).map((row) => ({ ...row.probe, host: row.host })),
    { label: "capture-host-visits" },
  );
  writeFileSync(OUT, `${JSON.stringify(captured, null, 2)}\n`);
  console.error(`capture-host-visits: wrote ${OUT}`);
}

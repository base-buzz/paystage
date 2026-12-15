#!/usr/bin/env node
/**
 * Read each sampled provider's path list from its own page URL, then call a listed path to re-derive the
 * price from its 402 and decide liveness from the path answering (#778 / R127).
 *
 * The observatory list publishes `endpoints: 4` and `cheapestUsd`; the provider's `page` URL publishes the
 * paths themselves. This capture does three things for a deterministic sample of provider records:
 *
 *   1. fetches `page` and parses the `Paid endpoints` table into the full path list (R127: every one of
 *      30 sampled pages listed a list, 3–103 paths);
 *   2. calls up to eight listed paths (the page's cheapest first, plus the first listed path) and records
 *      the 402's amount beside the record's stored `cheapestUsd` — `matched`, `mismatch`, or an honest
 *      `no-challenge`/`error` when the path answered with something else;
 *   3. records the path's HTTP status as the liveness evidence. The root is read **only** when the path
 *      404s, to split a stale path from a dead host — never to decide that a host is live.
 *
 *   node scripts/capture-provider-paths.mjs                 # sample 30 from the committed provider record
 *   node scripts/capture-provider-paths.mjs --sample 60     # a larger sample
 *   node scripts/capture-provider-paths.mjs --dry           # fetch and print the summary, write nothing
 *
 * This is a maintenance command, not a CI step: CI reads the committed fixture and never touches the
 * network. Everything is paced and bounded, and every failed page/path is recorded with its failure, not
 * dropped. Exit 0 wrote · 1 no path was read at all · 2 the committed record is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProviderPaths, parseEndpointPage } from "./lib/provider-paths.mjs";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import {
  ARCHIVE_MARKER,
  DEFAULT_ARCHIVE_ROOT,
  archiveChallenge,
  assertProbeChallengesArchived,
  challengeArchivePointer,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "scripts/fixtures/r127-provider-paths.json");
const PAGE_BASE = "https://logicnodes.io/observatory/p/";
const USER_AGENT = "paystage/1.0 (+https://paystage.xyz)";
const TIMEOUT_MS = 15_000;
const PATH_PROBE_CAP = 8;
const DELAY_MS = 140;

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const sampleSize = Math.max(1, Number(flag("--sample") ?? "30"));
const dry = args.includes("--dry");
if (!Number.isInteger(sampleSize) || sampleSize > 200) {
  console.error("capture-provider-paths: --sample must be an integer from 1 to 200");
  process.exit(2);
}

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`capture-provider-paths: cannot read ${RECORD} — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const providers = Array.isArray(record.providers) ? record.providers : [];
if (providers.length === 0) {
  console.error("capture-provider-paths: the provider record has no rows");
  process.exit(2);
}

/**
 * A deterministic sample, seeded by the host so the same command re-reads the same 30 pages. A random
 * sample that changes every run cannot be compared with last week's, and a "random" pick that is really
 * the first 30 rows is the cheapest end of the price distribution, not the market.
 */
function seededSample(rows, size) {
  return [...rows]
    .map((row) => ({ row, key: createHash("sha256").update(`778:${row.host}`).digest("hex") }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(0, size)
    .map((entry) => entry.row);
}
const sample = seededSample(providers, sampleSize);

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const readOn = new Date().toISOString().slice(0, 10);

/**
 * One request through the shared recorder (#788/R131). A page or path that does not answer is a
 * recorded `fetch_failure`/`not_found`/`timeout` with its status and byte count — never an empty list
 * that a parser can mistake for "the page has no data".
 */
async function fetchRecordedUrl(url, { method = "GET", body } = {}) {
  const result = await fetchRecorded(url, {
    method,
    headers: method === "POST" ? { "content-type": "application/json", "user-agent": USER_AGENT } : { "user-agent": USER_AGENT },
    body: method === "POST" ? body ?? "{}" : undefined,
    redirect: "follow",
    timeoutMs: TIMEOUT_MS,
    attempts: 3,
    retryDelayMs: 500,
    okStatuses: (status) => status >= 200 && status < 500,
    allowEmptyBody: true,
  });
  return result;
}

/** Every amount the challenge offers, in the observatory's micro-USD unit. */
function amountsFromChallenge(body) {
  if (!body || typeof body !== "object") return [];
  const accepts = Array.isArray(body.accepts) ? body.accepts : [];
  const amounts = accepts
    .map((accept) => Number(accept?.amount ?? accept?.maxAmountRequired ?? NaN))
    .filter((value) => Number.isInteger(value) && value >= 0);
  if (amounts.length === 0 && Number.isInteger(Number(body.maxAmountRequired))) amounts.push(Number(body.maxAmountRequired));
  return amounts;
}

/**
 * Read a 402 challenge from the body, or from the base64 `payment-required` header x402 v2 uses when the
 * body is empty (R128). The header is decoded before the path is called "no amount".
 */
function readChallenge(result) {
  let body = null;
  let source = "body";
  try {
    body = result.body ? JSON.parse(result.body) : null;
  } catch {
    body = null;
  }
  if (amountsFromChallenge(body).length === 0) {
    const header = result.headers?.get?.("payment-required") ?? result.headers?.get?.("x-payment-required");
    if (header) {
      try {
        body = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
        source = "payment-required-header";
      } catch {
        /* A malformed header stays a body-less challenge; the verdict is honest about it. */
      }
    }
  }
  return { status: result.status, amountsMicroUsd: amountsFromChallenge(body), source };
}

async function probePath(path) {
  const readAt = new Date().toISOString();
  const host = new URL(path.url).host;
  const result = await fetchRecordedUrl(path.url, { method: path.method });
  const recorded = recordOf(result);
  let challenge = { status: result.status, amountsMicroUsd: [], source: null };
  /** #1200: archive the raw 402 challenge before returning the probe record. */
  const challengeArchive =
    result.status === 402 && !dry
      ? challengeArchivePointer(
          archiveChallenge({
            root: DEFAULT_ARCHIVE_ROOT,
            host,
            url: path.url,
            path: path.path,
            method: path.method,
            status: result.status,
            statusText: result.statusText,
            headers: result.headers,
            body: result.body,
            readAt,
            source: "capture-provider-paths",
          }),
        )
      : null;
  if (result.status === 402) challenge = readChallenge(result);
  let root = { status: null, error: null, bytes: 0, outcome: "not_found", attempts: 0, elapsedMs: 0 };
  if (result.status === 404) {
    root = recordOf(await fetchRecordedUrl(new URL(path.url).origin + "/"));
  }
  return {
    probe: {
      ...recorded,
      pathStatus: result.status,
      pathError: result.error,
      pathOutcome: result.outcome,
      rootStatus: root.status ?? null,
      rootError: root.error ?? null,
      rootOutcome: root.outcome ?? null,
      readOn,
      readAt,
      challengeArchive,
    },
    challenge,
    error: result.error,
  };
}

/** The paths worth calling: the page's cheapest (the price the record carries), plus the first listed. */
function chooseProbes(paths) {
  const chosen = [];
  const seen = new Set();
  const add = (path) => {
    const key = `${path.method} ${path.url}`;
    if (seen.has(key) || chosen.length >= PATH_PROBE_CAP) return;
    seen.add(key);
    chosen.push(path);
  };
  if (paths[0]) add(paths[0]);
  for (const path of [...paths].sort((a, b) => (a.pagePriceUsd ?? Infinity) - (b.pagePriceUsd ?? Infinity) || a.url.localeCompare(b.url))) add(path);
  return chosen;
}

const captured = [];
for (const provider of sample) {
  const page = `${PAGE_BASE}${encodeURIComponent(provider.host)}`;
  const row = {
    host: provider.host,
    name: provider.name ?? null,
    page,
    pageStatus: null,
    pageError: null,
    stored: {
      endpointCount: Number.isInteger(provider.endpointCount) ? provider.endpointCount : null,
      cheapestUsdMicroUsd: Number.isInteger(provider.priceMicroUsd) ? provider.priceMicroUsd : null,
      cheapestPath: provider.path ?? null,
    },
    paths: [],
  };
  try {
    await sleep(DELAY_MS);
    const result = await fetchRecordedUrl(page);
    Object.assign(row, {
      pageStatus: result.status,
      pageError: result.error,
      pageOutcome: result.outcome,
      pageBytes: result.bytes,
      pageAttempts: result.attempts,
      pageElapsedMs: result.elapsedMs,
      pageReadOn: readOn,
    });
    if (result.status !== 200) {
      row.pageError = result.error ?? `HTTP ${result.status}`;
    } else {
      const parsed = parseEndpointPage(result.body);
      row.paths = parsed.paths;
      if (!parsed.found) row.pageError = "page has no Paid endpoints section";
      else if (parsed.paths.length === 0) row.pageError = "Paid endpoints section lists no path";
    }
  } catch (error) {
    row.pageError = error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120);
    row.pageOutcome = "fetch_failure";
    row.pageReadOn = readOn;
  }

  const probes = chooseProbes(row.paths);
  for (const path of probes) {
    await sleep(DELAY_MS);
    const probed = await probePath(path);
    path.probe = probed.probe;
    path.challenge = probed.challenge;
    if (probed.error) path.challengeError = probed.error;
  }
  captured.push(row);
  const listed = row.paths.length;
  const live = row.paths.filter((path) => path.probe && classify(path) === "live").length;
  console.error(
    `capture-provider-paths: ${provider.host} — page ${row.pageStatus ?? row.pageError}, ${listed} path(s), ${probes.length} probed, ${live} live`,
  );
}

function classify(path) {
  const status = path.probe?.pathStatus;
  if (status === 404) return path.probe.rootStatus !== null && path.probe.rootStatus !== 404 ? "stale-path" : "dead-host";
  return Number.isInteger(status) ? "live" : "dead-host";
}

const sampled = {
  schema: "paystage-provider-paths-sample/v1",
  challengeArchive: ARCHIVE_MARKER,
  id: "r127",
  sampledOn: readOn,
  source: {
    name: "x402 Observatory",
    pageUrl: `${PAGE_BASE}<host>`,
    providerRecord: "apps/console/src/lib/provider-resources.generated.json",
    note:
      "A deterministic 30-host sample seeded by host. Each provider's own page URL was read for its full path list; up to eight listed paths were called (the page's cheapest first plus the first listed) to re-derive the 402 amount and decide liveness from the path answering. The root is read only when a path 404s, to tell a stale path from a dead host.",
  },
  providers: captured,
};

const preview = deriveProviderPaths(sampled);
const { providers: _rows, ...summary } = preview;
console.log(JSON.stringify(summary, null, 2));

if (preview.population.pathsRead === 0) {
  console.error("capture-provider-paths: no page listed a path — refusing to write an empty record");
  process.exit(1);
}

if (!dry) {
  const probeRecords = [];
  for (const provider of sampled.providers) {
    for (const path of provider.paths) {
      if (!path.probe) continue;
      probeRecords.push({
        host: provider.host,
        url: path.url,
        path: path.path,
        method: path.method,
        status: path.probe.pathStatus,
        readAt: path.probe.readAt ?? path.probe.readOn,
        challengeArchive: path.probe.challengeArchive ?? null,
      });
    }
  }
  assertProbeChallengesArchived(probeRecords, { label: "capture-provider-paths" });
  writeFileSync(OUT, `${JSON.stringify(sampled, null, 2)}\n`);
  console.error(`capture-provider-paths: wrote ${OUT}`);
}

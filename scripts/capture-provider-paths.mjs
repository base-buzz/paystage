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

async function fetchText(url, method = "GET") {
  const response = await fetch(url, {
    method,
    headers: method === "POST" ? { "content-type": "application/json", "user-agent": USER_AGENT } : { "user-agent": USER_AGENT },
    body: method === "POST" ? "{}" : undefined,
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response;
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
async function readChallenge(response) {
  let body = await response.json().catch(() => null);
  let source = "body";
  if (amountsFromChallenge(body).length === 0) {
    const header = response.headers.get("payment-required") ?? response.headers.get("x-payment-required");
    if (header) {
      try {
        body = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
        source = "payment-required-header";
      } catch {
        /* A malformed header stays a body-less challenge; the verdict is honest about it. */
      }
    }
  }
  return { status: response.status, amountsMicroUsd: amountsFromChallenge(body), source };
}

async function probePath(path) {
  try {
    const response = await fetchText(path.url, path.method);
    const challenge = response.status === 402 ? await readChallenge(response) : { status: response.status, amountsMicroUsd: [], source: null };
    let rootStatus = null;
    let rootError = null;
    if (response.status === 404) {
      try {
        const root = await fetchText(new URL(path.url).origin + "/");
        rootStatus = root.status;
      } catch (error) {
        rootError = error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120);
      }
    }
    return {
      probe: { pathStatus: response.status, pathError: null, rootStatus, rootError, readOn },
      challenge,
      error: null,
    };
  } catch (error) {
    return {
      probe: { pathStatus: null, pathError: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120), rootStatus: null, rootError: null, readOn },
      challenge: null,
      error: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
    };
  }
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
    const response = await fetchText(page);
    row.pageStatus = response.status;
    if (!response.ok) {
      row.pageError = `HTTP ${response.status}`;
    } else {
      const parsed = parseEndpointPage(await response.text());
      row.paths = parsed.paths;
      if (!parsed.found) row.pageError = "page has no Paid endpoints section";
      else if (parsed.paths.length === 0) row.pageError = "Paid endpoints section lists no path";
    }
  } catch (error) {
    row.pageError = error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120);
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
  const live = row.paths.filter((path) => path.probe && classify(row)).length;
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
  writeFileSync(OUT, `${JSON.stringify(sampled, null, 2)}\n`);
  console.error(`capture-provider-paths: wrote ${OUT}`);
}

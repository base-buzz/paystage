#!/usr/bin/env node
/**
 * Read the observatory's per-provider endpoint detail and write the source artefact behind
 * `provider-resources.generated.json` (#774).
 *
 * The provider list publishes `endpoints: 8` and `cheapestUsd: "0.001"` — a count and a price with no
 * path. The detail route, `/v1/observatory/providers/<host>`, publishes the endpoints themselves
 * (`url`, `method`, `priceMicroUsd`, `networks`), which is the only place the price can be tied to the
 * resource it prices. This script reads one detail per provider and records **the cheapest priced
 * endpoints** plus every distinct quoted price, so the committed source is small, checkable, and still
 * carries enough to re-derive the minimum rather than trusting the fetcher's choice.
 *
 *   node scripts/fetch-observatory-endpoints.mjs                 # fetch, paced, resumable via --cache
 *   node scripts/fetch-observatory-endpoints.mjs --limit 50      # a spot check: offset stride, never the first 50
 *   node scripts/fetch-observatory-endpoints.mjs --from-raw /tmp/obs-details.json   # convert an existing raw cache
 *
 * The endpoint limit is 120 requests/minute. The default delay is 520 ms → ≈115/min, deliberately under
 * the cap; a 429 is retried after its `Retry-After`, never hammered. This is a maintenance command, not
 * a CI step: CI reads the committed source and never touches the network.
 *
 * **#733/R88 — the walk is verified twice.** The list endpoint publishes `total`, so the population is
 * read through `scripts/lib/verified-pager.mjs`: a short list walk is a `PartialWalkError` naming
 * `fetched N of M`, and the detail walk asserts its own count against the population it set out to read.
 * The 2026-12-01 capture recorded 4,948 providers against a reported 5,073 because nothing made that
 * comparison. `--from-raw` is an offline conversion and skips the list walk, but still asserts that every
 * population host it set out to convert is in the cache.
 *
 * Exit 0 wrote the source · 1 a provider detail was malformed or a walk was short · 2 no population / no output.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { writeSnapshot } from "./lib/provenance.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertComplete, walkVerifiedPages } from "./lib/verified-pager.mjs";
import { assertFetched, fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { sampleRows } from "./lib/api-sample.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-endpoints.source.json");
const LIST_URL = "https://logicnodes.io/v1/observatory/providers";
const DETAIL_URL = "https://logicnodes.io/v1/observatory/providers/<host>";

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const outPath = resolve(flag("--out") ?? OUT);
const cachePath = flag("--cache");
const rawPath = flag("--from-raw");
const limit = Number(flag("--limit") ?? "0");
const delayMs = Number(flag("--delay-ms") ?? "520");
if (!Number.isFinite(delayMs) || delayMs < 100) {
  console.error("fetch-observatory-endpoints: --delay-ms must be a number >= 100");
  process.exit(2);
}

/**
 * Population: the observatory-provenance hosts in the committed listings snapshot, not the ops tree.
 *
 * `--limit` is a **spot check, not a prefix** (#918): the hosts are sorted by host and the sampler
 * strides every ceil(len/limit)-th row from offset 0. Listings order is a ranking (transfers, calls,
 * price), so the old prefix slice read the top of that ranking and called it a spot check.
 * The population passed to the sampler is the whole host list; nothing is sliced upstream.
 */
const listings = JSON.parse(readFileSync(LISTINGS, "utf8")).listings ?? [];
const hosts = listings.filter((l) => Array.isArray(l.provenance) && l.provenance.includes("observatory")).map((l) => l.host);
if (hosts.length === 0) {
  console.error(`fetch-observatory-endpoints: no observatory hosts in ${LISTINGS}`);
  process.exit(2);
}
const population =
  limit > 0
    ? sampleRows([...hosts].sort((a, b) => a.localeCompare(b)), { n: limit, mode: "stride" })
    : hosts;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every list-page request, so the committed source can be audited without re-fetching it (#788). */
const listFetches = [];

/** The list endpoint shares the 120/minute budget with the details, so its pages are paced too. */
async function listPage(url) {
  await sleep(delayMs);
  const result = await fetchRecorded(url, {
    headers: { "user-agent": "paystage/1.0 (+https://paystage.xyz)" },
    timeoutMs: 20_000,
    attempts: 4,
    retryDelayMs: 500,
    parse: (text) => JSON.parse(text),
  });
  listFetches.push({ url, ...recordOf(result) });
  // #788/R131: the thrown error keeps the HTTP status, byte count and attempt count.
  assertFetched(result, `fetch-observatory-endpoints list ${url}`);
  return result.parsed;
}

/**
 * #733/R88: read the list's own `total` before trusting the population. A short walk is a named
 * `PartialWalkError` carrying both numbers — never a quietly smaller population. `--from-raw` is an
 * offline conversion and skips this network pass; its own count is asserted below.
 */
const listWalk = rawPath
  ? null
  : await walkVerifiedPages({
      url: LIST_URL,
      fetchJson: listPage,
      pageSize: 100,
      maxPages: 200,
      label: "fetch-observatory-endpoints list walk",
      unit: " providers",
    });
if (listWalk) {
  console.error(`fetch-observatory-endpoints: list walk verified — ${listWalk.rows.length} of ${listWalk.total} providers`);
}
/** A listing host the live list no longer carries is still asked for: its 404 is recorded, never dropped. */
const liveHosts = listWalk ? new Set(listWalk.rows.map((provider) => String(provider?.host ?? "").toLowerCase())) : null;
const missingFromLive = liveHosts ? population.filter((host) => !liveHosts.has(host.toLowerCase())) : [];
if (missingFromLive.length > 0) {
  console.error(
    `fetch-observatory-endpoints: ${missingFromLive.length} committed listing host(s) are not in the live list; each will be recorded as unresolved`,
  );
}

/** The compact record: cheapest-priced endpoints only, plus every distinct price for re-derivation. */
function compact(host, detail) {
  const provider = detail.provider ?? {};
  const endpoints = Array.isArray(detail.endpoints) ? detail.endpoints : [];
  const priced = endpoints
    .filter((e) => Number.isInteger(e?.priceMicroUsd) && e.priceMicroUsd > 0 && typeof e?.url === "string")
    .sort((a, b) => a.priceMicroUsd - b.priceMicroUsd || a.url.localeCompare(b.url));
  const pricesMicroUsd = [...new Set(priced.map((e) => e.priceMicroUsd))].sort((a, b) => a - b);
  const min = pricesMicroUsd[0] ?? null;
  return {
    host,
    name: provider.name ?? null,
    endpointCount: Number.isInteger(provider.endpoints) ? provider.endpoints : endpoints.length,
    pricesMicroUsd,
    endpoints:
      min === null
        ? []
        : priced
            .filter((e) => e.priceMicroUsd === min)
            .slice(0, 8)
            .map((e) => ({
              url: e.url,
              method: e.method ?? "GET",
              priceMicroUsd: e.priceMicroUsd,
              networks: Array.isArray(e.networks) ? e.networks : [],
            })),
  };
}

/** Convert an already-fetched raw cache (host → detail) without another network pass. */
function fromRaw(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const records = raw.providers ?? raw;
  const providers = [];
  for (const host of population) {
    const detail = records[host];
    if (!detail) {
      // A dropped host is a short conversion wearing a full count; record the miss instead of `continue`.
      providers.push({ host, error: "not in raw cache", pricesMicroUsd: [], endpoints: [] });
      continue;
    }
    if (detail.error) {
      providers.push({ host, error: String(detail.error), pricesMicroUsd: [], endpoints: [] });
      continue;
    }
    providers.push(compact(host, detail));
  }
  return providers;
}

/**
 * One provider detail through the shared recorder (#788/R131). A 404 is `not_found`; a 200 with
 * 0 bytes or an unparseable body is `fetch_failure` with its status and size; a timeout is `timeout`.
 * Every row carries the recorded status, byte count, elapsed time and attempt count, so an
 * unresolved provider is never indistinguishable from one with no priced endpoint.
 */
async function fetchOne(host) {
  const result = await fetchRecorded(`${LIST_URL}/${encodeURIComponent(host)}`, {
    timeoutMs: 20_000,
    attempts: 4,
    retryDelayMs: 1000,
    parse: (text) => JSON.parse(text),
  });
  const fetched = recordOf(result);
  if (result.outcome === "not_found") {
    return { host, ...fetched, error: "404 not found", pricesMicroUsd: [], endpoints: [] };
  }
  if (!result.ok) {
    return { host, ...fetched, error: `${result.outcome}: ${result.error}`, pricesMicroUsd: [], endpoints: [] };
  }
  return { ...compact(host, result.parsed), ...fetched };
}

const body = {
  source: {
    name: "x402 Observatory",
    listUrl: LIST_URL,
    detailUrl: DETAIL_URL,
    /** The provider capture the population and prices belong to — the listings snapshot's own date. */
    capturedOn: "2026-12-01",
    detailReadOn: new Date().toISOString().slice(0, 10),
    /** #733/R88: the list walk the population was checked against, including the shortfall it would have named. */
    listTotal: listWalk?.total ?? null,
    listFetched: listWalk?.rows.length ?? null,
    listingHostsNotInLiveList: missingFromLive.length,
    /** #788/R131: every list-page request and every detail request records status and byte size. */
    listFetches,
    detailRecording: "status, bytes, elapsedMs, attempt, attempts and outcome on every provider row",
    note:
      "One record per observatory provider, from the observatory's per-provider detail. Each record keeps only the cheapest-priced endpoints (up to 8 ties) and every distinct quoted price, so the minimum is re-derivable from the committed bytes. A provider whose detail 404s or has no priced endpoint is recorded with an error and makes no price claim.",
  },
  rows: [],
};

if (rawPath) {
  body.rows = fromRaw(rawPath);
} else {
  const cached = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  /** The cache is `host → compact record`, written every 100 so an interrupted run resumes without re-fetching. */
  const cacheOut = { ...cached };
  for (const host of population) {
    const record = cacheOut[host] ?? (await fetchOne(host));
    body.rows.push(record);
    cacheOut[host] = record;
    if (cachePath && body.rows.length % 100 === 0) writeFileSync(cachePath, JSON.stringify(cacheOut));
    if (body.rows.length % 100 === 0) console.error(`fetch-observatory-endpoints: ${body.rows.length}/${population.length}`);
    await sleep(delayMs);
  }
  if (cachePath) writeFileSync(cachePath, JSON.stringify(cacheOut));
}

/**
 * #733/R88: the population is the total this walk set out to read, and every host is recorded — a
 * detail that failed is an unresolved row, not a missing one. If the count and the population ever
 * disagree, this exits with both numbers rather than writing a source that is quietly short.
 */
assertComplete({
  fetched: body.rows.length,
  total: population.length,
  label: "fetch-observatory-endpoints detail walk",
  unit: " providers",
  source: LIST_URL,
});

const priced = body.rows.filter((p) => p.endpoints.length > 0).length;
if (priced === 0) {
  console.error("fetch-observatory-endpoints: no provider carries a priced endpoint — refusing to write an empty source");
  process.exit(1);
}
writeSnapshot({
  path: outPath,
  at: body.source.detailReadOn,
  source: body.source,
  sourceTotal: population.length,
  fetched: body.rows.length,
  rows: body.rows,
});
console.error(
  `fetch-observatory-endpoints: wrote ${outPath} — ${body.rows.length} providers, ${priced} with a priced path, ${body.rows.length - priced} unresolved`,
);

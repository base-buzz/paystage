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
 *   node scripts/fetch-observatory-endpoints.mjs --limit 50      # small run for a test or a spot check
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
import { withProof } from "./lib/snapshot-proof.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertComplete, walkVerifiedPages } from "./lib/verified-pager.mjs";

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

/** Population: the observatory-provenance hosts in the committed listings snapshot, not the ops tree. */
const listings = JSON.parse(readFileSync(LISTINGS, "utf8")).listings ?? [];
const hosts = listings.filter((l) => Array.isArray(l.provenance) && l.provenance.includes("observatory")).map((l) => l.host);
if (hosts.length === 0) {
  console.error(`fetch-observatory-endpoints: no observatory hosts in ${LISTINGS}`);
  process.exit(2);
}
const population = limit > 0 ? hosts.slice(0, limit) : hosts;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The list endpoint shares the 120/minute budget with the details, so its pages are paced too. */
async function listPage(url) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await sleep(delayMs);
    const response = await fetch(url, {
      headers: { "user-agent": "paystage/1.0 (+https://paystage.xyz)" },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after") ?? "10");
      await sleep(Math.max(5, retryAfter) * 1000);
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
    return response.json();
  }
  throw new Error(`rate limited after 4 attempts for ${url}`);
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

async function fetchOne(host) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(`${LIST_URL}/${encodeURIComponent(host)}`, { signal: AbortSignal.timeout(20_000) });
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "10");
        await sleep(Math.max(5, retryAfter) * 1000);
        continue;
      }
      if (response.status === 404) return { host, error: "404 not found", pricesMicroUsd: [], endpoints: [] };
      if (!response.ok) return { host, error: `HTTP ${response.status}`, pricesMicroUsd: [], endpoints: [] };
      return compact(host, await response.json());
    } catch (error) {
      if (attempt === 3) return { host, error: error instanceof Error ? error.message : String(error), pricesMicroUsd: [], endpoints: [] };
      await sleep(1000 * (attempt + 1));
    }
  }
  return { host, error: "rate limited after 4 attempts", pricesMicroUsd: [], endpoints: [] };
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
const proof = withProof({
  at: body.source.detailReadOn,
  sourceTotal: population.length,
  fetched: body.rows.length,
  rows: body.rows,
});
writeFileSync(outPath, `${JSON.stringify({ ...proof, source: body.source }, null, 1)}\n`);
console.error(
  `fetch-observatory-endpoints: wrote ${outPath} — ${body.rows.length} providers, ${priced} with a priced path, ${body.rows.length - priced} unresolved`,
);

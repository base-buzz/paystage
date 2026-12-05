#!/usr/bin/env node
/**
 * #723 — scan the 100 largest municipal Socrata portals for unclaimed-property datasets.
 *
 *   node scripts/scan-municipal-socrata.mjs            # offline: read and validate the committed artefact
 *   node scripts/scan-municipal-socrata.mjs --scan     # live: query Socrata, rewrite the artefact
 *   node scripts/scan-municipal-socrata.mjs --scan --limit 5   # short run for a smoke test
 *
 * Why `search_context`: Socrata's catalogue is **federated**. Without `search_context`, a query
 * against one portal returns other jurisdictions' datasets, so a national trend can be read out
 * of one city's list. Every request pins the portal, and every result is classified against that
 * portal's own domains; a foreign hit is labelled and never counted in the portal's totals.
 *
 * A hit is usable only when it is tabular, carries an amount column, and carries an owner
 * identifier. A names-only list is still a hit, but it is counted in `withoutAmounts` with its
 * reason — "is this name on the list" is not "how much".
 *
 * CI never runs the network half; `scripts/check-municipal-socrata.mjs` validates the committed
 * artefact and the tests in `scripts/municipal-socrata.test.mjs` prove the classification.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  countPortal,
  hitRecord,
  normalizeDomain,
  summarize,
  validateScan,
} from "./lib/municipal-socrata.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORTALS = join(ROOT, "data/municipal-socrata/portals.json");
const OUT = join(ROOT, "docs/state/municipal-socrata-scan.json");
const API = "https://api.us.socrata.com/api/catalog/v1";
const QUERIES = ["unclaimed", "unclaimed property", "unclaimed money", "uncashed check", "escheat"];
const LIMIT = 50;
const TIMEOUT_MS = 30_000;
const CONCURRENCY = 6;
const READ_AT = new Date().toISOString().slice(0, 10);

const args = process.argv.slice(2);
const scanMode = args.includes("--scan");
const limitArg = args.indexOf("--limit");
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`scan-municipal-socrata: cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

function portalList() {
  const source = readJson(PORTALS, "data/municipal-socrata/portals.json");
  if (!Array.isArray(source.portals) || source.portals.length === 0) {
    console.error("scan-municipal-socrata: portals.json has no portals");
    process.exit(2);
  }
  return source;
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function catalogUrl(query, domain) {
  const params = new URLSearchParams({ q: query, search_context: domain, limit: String(LIMIT) });
  return `${API}?${params}`;
}

async function rowCounts(hit) {
  const base = `https://${hit.domain}/resource/${hit.resourceId}.json`;
  const counts = { rowCount: null, distinctOwners: null, basis: null };
  try {
    const rows = await fetchJson(`${base}?$select=count(*)`);
    counts.rowCount = Number(Object.values(rows?.[0] ?? {})[0]);
  } catch {
    /* a row count that cannot be read stays null, never zero */
  }
  const owner = hit.ownerColumns?.[0];
  if (owner) {
    try {
      const rows = await fetchJson(`${base}?$select=count(distinct ${encodeURIComponent(owner)})`);
      const value = Number(Object.values(rows?.[0] ?? {})[0]);
      if (Number.isFinite(value) && value > 0) counts.distinctOwners = value;
    } catch {
      /* fall back to the row count */
    }
  }
  const basisCount = counts.distinctOwners ?? counts.rowCount;
  if (basisCount !== null && hit.portalPopulation) {
    counts.basis = counts.distinctOwners !== null ? "distinct owner identifiers" : "rows";
    counts.hitRate = basisCount / hit.portalPopulation;
  }
  return counts;
}

async function resolveHost(portal) {
  /* A moved portal usually answers on a declared alias (Marin .org → .gov). Try the primary
     first so the artefact records the host that actually answered, not the one we hoped for. */
  for (const host of [portal.domain, ...(portal.aliases ?? [])].filter(Boolean)) {
    try {
      await fetchJson(catalogUrl("unclaimed", host));
      return host;
    } catch {
      /* try the next declared host */
    }
  }
  return portal.domain;
}

async function scanPortal(portal) {
  const queries = [];
  const byResource = new Map();
  const queriedDomain = await resolveHost(portal);
  for (const query of QUERIES) {
    const record = { query, date: READ_AT, url: catalogUrl(query, queriedDomain), resultSetSize: null, returned: 0, status: "ok" };
    try {
      const body = await fetchJson(record.url);
      record.resultSetSize = body.resultSetSize ?? null;
      record.returned = body.results?.length ?? 0;
      for (const result of body.results ?? []) {
        const id = result?.resource?.id;
        if (!id) continue;
        if (!byResource.has(id)) byResource.set(id, { result, queries: [] });
        byResource.get(id).queries.push(query);
      }
    } catch (error) {
      record.status = "error";
      record.note = String(error?.message ?? error).slice(0, 160);
    }
    queries.push(record);
  }

  const hits = [];
  for (const { result, queries: foundBy } of byResource.values()) {
    const hit = hitRecord(portal, result, { query: foundBy[0], scannedAt: READ_AT });
    hit.queries = foundBy;
    hit.portalPopulation = portal.population ?? null;
    if (hit.usable) Object.assign(hit, await rowCounts(hit));
    hits.push(hit);
  }

  const reachable = queries.some((record) => record.status === "ok");
  const portalRecord = {
    id: portal.id,
    domain: portal.domain,
    queriedDomain,
    aliases: portal.aliases ?? [],
    jurisdiction: portal.jurisdiction,
    state: portal.state,
    kind: portal.kind,
    population: portal.population ?? null,
    populationSource: portal.populationSource ?? null,
    status: reachable ? "ok" : "unreachable",
    queries,
    hits,
  };
  portalRecord.counts = countPortal(portalRecord);
  return portalRecord;
}

async function federationProbe() {
  /* The control: the same query without `search_context`. This is the trap, recorded rather
     than counted — it shows how many jurisdictions one unpinned search returns. */
  const record = { query: "unclaimed", date: READ_AT, searchContext: null, resultSetSize: null, returned: 0, domains: [], note: "unpinned control; not part of any portal's counts" };
  try {
    const body = await fetchJson(`${API}?q=unclaimed&limit=${LIMIT}`);
    record.resultSetSize = body.resultSetSize ?? null;
    record.returned = body.results?.length ?? 0;
    const counts = new Map();
    for (const result of body.results ?? []) {
      const domain = normalizeDomain(result?.metadata?.domain);
      if (domain) counts.set(domain, (counts.get(domain) ?? 0) + 1);
    }
    record.domains = [...counts.entries()].map(([domain, count]) => ({ domain, count })).sort((a, b) => b.count - a.count);
  } catch (error) {
    record.status = "error";
    record.note = String(error?.message ?? error).slice(0, 160);
  }
  return record;
}

async function runScan() {
  const source = portalList();
  const portals = source.portals.slice(0, Number.isFinite(limit) ? limit : undefined);
  console.log(`scan-municipal-socrata: ${portals.length} portals, ${QUERIES.length} pinned queries each, ${READ_AT}`);
  const results = new Array(portals.length);
  let next = 0;
  async function worker() {
    while (next < portals.length) {
      const index = next++;
      const portal = portals[index];
      results[index] = await scanPortal(portal);
      const counts = results[index].counts;
      console.log(`  ${String(index + 1).padStart(3)}/${portals.length} ${portal.domain} — ${results[index].status}, ${counts.hits} hit(s), ${counts.withAmounts} with amounts, ${counts.foreign} foreign`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, portals.length) }, worker));
  const federation = await federationProbe();
  const summary = summarize(results);
  const artefact = {
    schemaVersion: 1,
    scannedAt: READ_AT,
    queries: QUERIES,
    selection: source.selection,
    federation,
    portals: results,
    summary,
  };
  const problems = validateScan(artefact);
  if (problems.length) {
    console.error(`scan-municipal-socrata: refusing to write an invalid artefact:`);
    for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  writeFileSync(OUT, `${JSON.stringify(artefact, null, 2)}\n`);
  console.log(`wrote ${OUT}`);
  return artefact;
}

function printSummary(artefact) {
  const summary = summarize(artefact.portals);
  const best = summary.bestCandidate;
  console.log(`municipal Socrata scan — ${artefact.scannedAt}, ${artefact.queries.join(" | ")}`);
  console.log(
    `portals ${summary.portals} (${summary.reachable} reachable, ${summary.failed} failed) · hits ${summary.hits} ` +
      `(own ${summary.own}, foreign ${summary.foreign}) · with amounts ${summary.withAmounts} · without ${summary.withoutAmounts} · usable ${summary.usable}`,
  );
  console.log(`federation control: ${artefact.federation?.resultSetSize ?? "?"} results across ${artefact.federation?.domains?.length ?? 0} domains without search_context`);
  if (best) {
    const rate = best.hitRate !== null ? `${(best.hitRate * 100).toFixed(3)}% of population` : "rate not computed";
    console.log(`best candidate: ${best.name} (${best.portal}) — ${best.rowCount ?? "?"} rows, ${rate} — ${best.url}`);
  } else {
    console.log("best candidate: none — no own dataset carries an amount column");
  }
}

if (scanMode) {
  runScan()
    .then((artefact) => printSummary(artefact))
    .catch((error) => {
      console.error(`scan-municipal-socrata: ${String(error?.stack ?? error)}`);
      process.exit(1);
    });
} else {
  const artefact = readJson(OUT, "docs/state/municipal-socrata-scan.json");
  const problems = validateScan(artefact);
  printSummary(artefact);
  if (problems.length) {
    console.error(`check failed: ${problems.length} problem(s)`);
    for (const problem of problems.slice(0, 25)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log("artefact valid (offline; --scan refreshes it)");
}

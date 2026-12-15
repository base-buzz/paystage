#!/usr/bin/env node
/**
 * Refresh the 402board host-coverage snapshot (#1299).
 *
 * The board's coverage line reads `apps/console/src/lib/host-coverage.generated.json`. Its per-source
 * counts are not hand-maintained: this generator reads the dated source artifacts already in the
 * tree and re-derives the host counts and the union from their host sets.
 *
 *   node scripts/gen-host-coverage.mjs            # refresh from available source artifacts and write
 *   node scripts/gen-host-coverage.mjs --check    # validate the committed snapshot (and drift, when re-derivable)
 *   node scripts/gen-host-coverage.mjs --quiet
 *
 * What it reads, when present:
 *   - census: `apps/console/src/lib/market-observatory.providers.json` (rows[].host, dated `at`)
 *   - CDP and Circle (#1286): newest `data/discovery-index/YYYY-MM-DD.json[.gz]` (rows[].index/host)
 *     and `apps/console/src/lib/discovery-index.generated.json` (dates/resources)
 *   - x402-list.com (#1298): `apps/console/src/lib/x402-list.generated.json` or newest
 *     `data/x402-list/*.json[.gz]` (a host field or base_url/website_url/url per row)
 *   - PayAI: `data/payai/*.json[.gz]` or `apps/console/src/lib/payai*.generated.json`, when present
 *   - tools atlas: `apps/console/src/lib/listings.generated.json` rows carrying the `atlas` provenance
 *
 * When all five source host sets and the census host set are available the union and every
 * outside-census count are recomputed exactly. When only some sources are available the script
 * updates those sources' counts and leaves the union as recorded, warning what is missing; nothing
 * is invented from a partial source set.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  deriveHostCoverageFromSets,
  hostOfUrl,
  hostSet,
  validateHostCoverage,
} from "./lib/host-coverage.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GENERATED = join(ROOT, "apps/console/src/lib/host-coverage.generated.json");
const argv = process.argv.slice(2);
const CHECK = argv.includes("--check");
const QUIET = argv.includes("--quiet");

const log = (...parts) => {
  if (!QUIET) console.log("host-coverage:", ...parts);
};
const fail = (message) => {
  console.error(`host-coverage: ${message}`);
  process.exit(1);
};

const readText = (path) => {
  const bytes = readFileSync(path);
  return path.endsWith(".gz") ? gunzipSync(bytes).toString("utf8") : bytes.toString("utf8");
};
const readJson = (path) => JSON.parse(readText(path));

function newest(dir, pattern) {
  if (!existsSync(dir)) return null;
  const matches = readdirSync(dir)
    .filter((name) => pattern.test(name))
    .map((name) => join(dir, name))
    .filter((path) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    })
    .sort();
  return matches.at(-1) ?? null;
}

const dateOnly = (value) => {
  if (typeof value !== "string") return null;
  const date = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
};

const given = (artifactDate, currentDate) => {
  const date = dateOnly(artifactDate);
  if (!date) return true; // a source without its own date is still used; metadata keeps the recorded date
  return date >= String(currentDate ?? "");
};

const current = readJson(GENERATED);
const committedProblems = validateHostCoverage(current);
if (committedProblems.length > 0) {
  if (CHECK) {
    for (const problem of committedProblems) console.error(`  FAIL ${problem}`);
    fail(`${committedProblems.length} problem(s) in the committed snapshot`);
  }
  fail(`committed snapshot is invalid — ${committedProblems.join("; ")}`);
}

/** The census host set, used for every outside-census count. */
function loadCensus() {
  const candidates = [];
  const providersPath = join(ROOT, "apps/console/src/lib/market-observatory.providers.json");
  if (existsSync(providersPath)) candidates.push({ path: providersPath, kind: "providers" });
  const censusDir = join(ROOT, "data/discovery-index");
  if (existsSync(censusDir)) {
    const newestCensus = readdirSync(censusDir)
      .filter((name) => /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort()
      .at(-1);
    if (newestCensus) candidates.push({ path: join(censusDir, newestCensus), kind: "hosts" });
  }
  let best = null;
  for (const candidate of candidates) {
    try {
      const data = readJson(candidate.path);
      const rows = candidate.kind === "hosts"
        ? (Array.isArray(data?.hosts) ? data.hosts : Array.isArray(data?.rows) ? data.rows : [])
        : (Array.isArray(data?.rows) ? data.rows : []);
      const hosts = hostSet(
        rows.map((row) => (typeof row === "string" ? row : row?.host)).filter(Boolean),
      );
      if (hosts.size === 0) continue;
      const date =
        dateOnly(data?.at) ??
        dateOnly(candidate.path.match(/(\d{4}-\d{2}-\d{2})/)?.[1]);
      if (!best || String(date ?? "") > String(best.date ?? "")) {
        best = { hosts, date, path: candidate.path };
      }
    } catch {
      // Try the next candidate.
    }
  }
  return best;
}

/** The dated supply-capture payee list beside the census hosts (#1305). */
function loadCensusPayees() {
  const dir = join(ROOT, "data/discovery-index");
  if (!existsSync(dir)) return null;
  const name = readdirSync(dir)
    .filter((entry) => /^census-payees-\d{4}-\d{2}-\d{2}\.json$/.test(entry))
    .sort()
    .at(-1);
  if (!name) return null;
  try {
    const data = readJson(join(dir, name));
    const payees = Array.isArray(data?.payees) ? data.payees.length : null;
    if (!Number.isInteger(payees) || payees <= 0) return null;
    return { payees, date: dateOnly(data?.at ?? name.match(/(\d{4}-\d{2}-\d{2})/)?.[1]) };
  } catch {
    return null;
  }
}

/** CDP and Circle from #1286's captured snapshot and summary. */
function loadDiscoveryIndex() {
  const dir = join(ROOT, "data/discovery-index");
  const summaryPath = join(ROOT, "apps/console/src/lib/discovery-index.generated.json");
  const summary = existsSync(summaryPath) ? readJson(summaryPath) : null;
  const snapshotPath = newest(dir, /^\d{4}-\d{2}-\d{2}\.json(?:\.gz)?$/);
  if (!snapshotPath) {
    // #1284's summary has totals/dates but no host sets; it can still refresh dates/counts, never hosts.
    if (summary && !Array.isArray(summary.indexes) && summary.indexes) {
      const row = (id) => summary.indexes[id] ?? null;
      const cdp = row("cdp");
      const circle = row("circle");
      if (cdp || circle) {
        return { hostsByIndex: {}, meta: { cdp, circle }, date: dateOnly(summary.at), path: summaryPath };
      }
    }
    return null;
  }
  const snapshot = readJson(snapshotPath);
  const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
  const hostsByIndex = { cdp: new Set(), circle: new Set() };
  for (const row of rows) {
    const index = row?.index;
    const host = row?.host ?? hostOfUrl(row?.url);
    if ((index === "cdp" || index === "circle") && host) hostsByIndex[index].add(String(host).toLowerCase());
  }
  const meta = {};
  if (summary && !Array.isArray(summary.indexes) && summary.indexes) {
    for (const id of ["cdp", "circle"]) {
      const typeCounts = { http: 0, mcp: 0, other: 0 };
      for (const row of rows) {
        if (row?.index !== id) continue;
        if (row.type === "http") typeCounts.http += 1;
        else if (row.type === "mcp") typeCounts.mcp += 1;
        else typeCounts.other += 1;
      }
      meta[id] = { ...(summary.indexes[id] ?? {}), ...typeCounts };
    }
  }
  return {
    hostsByIndex,
    meta,
    date: dateOnly(snapshot?.at ?? summary?.at) ?? dateOnly(snapshotPath.slice(-16, -6)),
    path: snapshotPath,
  };
}

function x402ListRows(data) {
  if (Array.isArray(data)) return data;
  for (const key of ["rows", "services", "items", "data", "results", "resources"]) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  return null;
}

function hostFromRow(row) {
  if (!row || typeof row !== "object") return null;
  if (typeof row.host === "string" && row.host.trim() !== "") return row.host.trim().toLowerCase();
  for (const key of ["base_url", "website_url", "baseUrl", "websiteUrl", "url", "endpoint", "resource", "website"]) {
    const host = hostOfUrl(row[key]);
    if (host) return host;
  }
  return null;
}

function endpointsInRow(row) {
  if (!row || typeof row !== "object") return 0;
  if (Number.isInteger(row.endpoints)) return row.endpoints;
  if (Number.isInteger(row.endpoints_count)) return row.endpoints_count;
  if (Number.isInteger(row.endpointCount)) return row.endpointCount;
  if (Array.isArray(row.endpoints)) return row.endpoints.length;
  return 0;
}

function loadX402List() {
  const candidates = [];
  const libPath = join(ROOT, "apps/console/src/lib/x402-list.generated.json");
  if (existsSync(libPath)) candidates.push(libPath);
  for (const dir of ["data/x402-list", "data/x402-list.com", "data/x402list"]) {
    const full = join(ROOT, dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full).sort()) {
      if (/\.json(?:\.gz)?$/.test(name) && !/census/i.test(name)) candidates.push(join(full, name));
    }
  }
  if (candidates.length === 0) return null;
  for (const path of candidates.reverse()) {
    try {
      const data = readJson(path);
      const rows = x402ListRows(data);
      const hosts = rows ? hostSet(rows.map(hostFromRow).filter(Boolean)) : null;
      const date =
        dateOnly(data?.at ?? data?.date ?? data?.fetchedAt ?? data?.generatedAt) ??
        dateOnly(path.match(/(\d{4}-\d{2}-\d{2})/)?.[1]);
      const services =
        data?.counts?.services ??
        data?.totals?.services ??
        (Number.isInteger(data?.services) ? data.services : null) ??
        (rows ? rows.length : null);
      let endpoints = data?.counts?.endpoints ?? data?.totals?.endpoints ?? (Number.isInteger(data?.endpoints) ? data.endpoints : null);
      if (endpoints === null && rows) {
        const summed = rows.reduce((sum, row) => sum + endpointsInRow(row), 0);
        endpoints = summed > 0 ? summed : null;
      }
      if (hosts && hosts.size > 0) {
        return { hosts, date, services, endpoints, path };
      }
      // A summary without row hosts can still carry the per-source counts.
      if (Number.isInteger(data?.hosts) && Number.isInteger(data?.hostsOutsideCensus)) {
        return { recorded: { hosts: data.hosts, hostsOutsideCensus: data.hostsOutsideCensus }, date, services, endpoints, path };
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function loadPayai() {
  const candidates = [];
  const dirs = ["data/payai", "data/payai-discovery"];
  for (const dir of dirs) {
    const full = join(ROOT, dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full).sort()) {
      if (/\.json(?:\.gz)?$/.test(name)) candidates.push(join(full, name));
    }
  }
  const libDir = join(ROOT, "apps/console/src/lib");
  if (existsSync(libDir)) {
    for (const name of readdirSync(libDir).sort()) {
      if (/^payai.*\.generated\.json$/.test(name)) candidates.push(join(libDir, name));
    }
  }
  if (candidates.length === 0) return null;
  for (const path of candidates.reverse()) {
    try {
      const data = readJson(path);
      const rows = x402ListRows(data);
      const hosts = rows
        ? hostSet(
            rows
              .map((row) => {
                if (!row || typeof row !== "object") return null;
                if (typeof row.host === "string" && row.host.trim() !== "") return row.host.trim().toLowerCase();
                for (const key of ["resource", "url", "endpoint"]) {
                  const host = hostOfUrl(row[key]);
                  if (host) return host;
                }
                return null;
              })
              .filter(Boolean),
          )
        : null;
      const date =
        dateOnly(data?.at ?? data?.date ?? data?.fetchedAt ?? data?.generatedAt) ??
        dateOnly(path.match(/(\d{4}-\d{2}-\d{2})/)?.[1]);
      if (hosts && hosts.size > 0) return { hosts, date, path };
      if (Number.isInteger(data?.hosts) && Number.isInteger(data?.hostsOutsideCensus)) {
        return { recorded: { hosts: data.hosts, hostsOutsideCensus: data.hostsOutsideCensus }, date, path };
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function loadAtlas() {
  const path = join(ROOT, "apps/console/src/lib/listings.generated.json");
  if (!existsSync(path)) return null;
  try {
    const data = readJson(path);
    const rows = Array.isArray(data?.listings) ? data.listings : [];
    const hosts = hostSet(
      rows
        .filter((row) => Array.isArray(row?.provenance) && row.provenance.includes("atlas"))
        .map((row) => row?.host)
        .filter(Boolean),
    );
    if (hosts.size === 0) return null;
    return { hosts, path };
  } catch {
    return null;
  }
}

const censusArtifact = loadCensus();
const censusUsable =
  censusArtifact && censusArtifact.hosts.size > 0 && given(censusArtifact.date, current.census.date);
const censusHosts = censusUsable ? censusArtifact.hosts : null;

const discovery = loadDiscoveryIndex();
const censusPayees = loadCensusPayees();
const x402 = loadX402List();
const payai = loadPayai();
const atlas = loadAtlas();

const artifacts = {
  cdp: discovery?.hostsByIndex?.cdp && discovery.hostsByIndex.cdp.size > 0 ? { hosts: discovery.hostsByIndex.cdp, date: discovery.date, meta: discovery.meta?.cdp, path: discovery.path } : null,
  circle: discovery?.hostsByIndex?.circle && discovery.hostsByIndex.circle.size > 0 ? { hosts: discovery.hostsByIndex.circle, date: discovery.date, meta: discovery.meta?.circle, path: discovery.path } : null,
  payai,
  "x402-list": x402,
  "tools-atlas": atlas,
};

const currentById = new Map(current.sources.map((source) => [source.id, source]));
const setById = {};
const partial = { ...current, sources: current.sources.map((source) => ({ ...source })) };
const updatedIds = [];
const missing = [];

for (const [id, artifact] of Object.entries(artifacts)) {
  const recorded = currentById.get(id);
  if (!recorded) continue;
  if (!artifact) {
    missing.push(id);
    continue;
  }
  if (!given(artifact.date, recorded.date)) {
    missing.push(`${id} (older capture)`);
    continue;
  }
  if (artifact.hosts) {
    setById[id] = artifact.hosts;
    const target = partial.sources.find((source) => source.id === id);
    if (censusHosts) {
      const hosts = hostSet(artifact.hosts);
      target.hosts = hosts.size;
      target.hostsOutsideCensus = [...hosts].filter((host) => !censusHosts.has(host)).length;
    } else {
      target.hosts = hostSet(artifact.hosts).size;
    }
    if (artifact.date) target.date = artifact.date;
    if (artifact.meta) {
      const resources = artifact.meta.resources ?? artifact.meta.reportedTotal;
      if (Number.isInteger(resources)) {
        const countEntry = target.counts?.find((entry) => entry.unit === "resources");
        if (countEntry) countEntry.value = resources;
        else target.counts = [...(target.counts ?? []), { unit: "resources", value: resources }];
      }
      if (Number.isInteger(artifact.meta.mcp) && artifact.meta.mcp > 0) {
        const mcpEntry = target.counts?.find((entry) => entry.unit === "mcp resources");
        if (mcpEntry) mcpEntry.value = artifact.meta.mcp;
        else target.counts = [...(target.counts ?? []), { unit: "mcp resources", value: artifact.meta.mcp }];
      } else if (target.counts) {
        target.counts = target.counts.filter((entry) => entry.unit !== "mcp resources");
      }
      if (Number.isInteger(artifact.meta.http) && Number.isInteger(artifact.meta.mcp) && Number.isInteger(artifact.meta.pages)) {
        const resourceEntry = target.counts?.find((entry) => entry.unit === "resources");
        if (resourceEntry) {
          resourceEntry.note =
            artifact.meta.mcp > 0
              ? `${artifact.meta.http.toLocaleString("en-US")} http and ${artifact.meta.mcp} mcp resources across ${artifact.meta.pages} pages`
              : `${artifact.meta.http.toLocaleString("en-US")} http resources across ${artifact.meta.pages} pages`;
        }
      }
      if (Number.isInteger(artifact.meta.payees)) {
        const payeeEntry = target.counts?.find((entry) => entry.unit === "payees");
        if (payeeEntry) payeeEntry.value = artifact.meta.payees;
        else target.counts = [...(target.counts ?? []), { unit: "payees", value: artifact.meta.payees }];
      }
    }
    if (id === "x402-list") {
      if (Number.isInteger(artifact.services)) {
        const entry = target.counts?.find((c) => c.unit === "services");
        if (entry) entry.value = artifact.services;
        else target.counts = [...(target.counts ?? []), { unit: "services", value: artifact.services }];
      }
      if (Number.isInteger(artifact.endpoints)) {
        const entry = target.counts?.find((c) => c.unit === "endpoints");
        if (entry) entry.value = artifact.endpoints;
        else target.counts = [...(target.counts ?? []), { unit: "endpoints", value: artifact.endpoints }];
      }
    }
    updatedIds.push(id);
  } else if (artifact.recorded) {
    const target = partial.sources.find((source) => source.id === id);
    target.hosts = artifact.recorded.hosts;
    target.hostsOutsideCensus = artifact.recorded.hostsOutsideCensus;
    if (artifact.date) target.date = artifact.date;
    updatedIds.push(id);
  }
}

if (censusPayees && Number.isInteger(censusPayees.payees)) {
  const recordedDate = dateOnly(partial.census.payeeDate) ?? "";
  if (!recordedDate || (censusPayees.date ?? "") >= recordedDate) {
    partial.census.payees = censusPayees.payees;
    if (censusPayees.date) partial.census.payeeDate = censusPayees.date;
  }
}

if (censusUsable) {
  if (partial.census.hosts !== censusHosts.size) {
    partial.census.hosts = censusHosts.size;
    if (censusArtifact.date) partial.census.date = censusArtifact.date;
    // Keep the recorded union equation internally consistent; the full union is re-derived below when every set exists.
    partial.union.hosts = partial.census.hosts + partial.union.hostsOutsideCensus;
  } else if (censusArtifact.date && censusArtifact.date > partial.census.date) {
    partial.census.date = censusArtifact.date;
  }
}

const allIds = current.sources.map((source) => source.id);
const fullSetsAvailable = Boolean(censusHosts) && allIds.every((id) => setById[id] && setById[id].size > 0);

let next = partial;
if (fullSetsAvailable) {
  try {
    next = deriveHostCoverageFromSets({
      at: maxDate([censusArtifact?.date, ...current.sources.map((source) => partial.sources.find((item) => item.id === source.id)?.date)]) ?? current.at,
      census: { ...partial.census, hosts: censusHosts },
      sources: partial.sources.map((source) => ({ ...source, hosts: setById[source.id] })),
      method: current.method,
      note: current.note,
    });
  } catch (error) {
    fail(`could not re-derive from source host sets — ${error instanceof Error ? error.message : String(error)}`);
  }
} else if (!CHECK) {
  const remaining = allIds.filter((id) => !setById[id] || setById[id].size === 0);
  log(`union left as recorded (${current.union.hosts.toLocaleString("en-US")} hosts); full re-derivation needs host sets for: ${remaining.join(", ")}`);
}

const problems = validateHostCoverage(next);
if (problems.length > 0) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  fail(`derived snapshot is invalid — ${problems.length} problem(s)`);
}

function maxDate(dates) {
  const valid = dates.map(dateOnly).filter(Boolean).sort();
  return valid.at(-1) ?? null;
}

if (CHECK) {
  const fullDrift = fullSetsAvailable && JSON.stringify(next) !== JSON.stringify(current);
  if (fullDrift) {
    console.error("host-coverage: the committed snapshot has drifted from the source host sets — run `node scripts/gen-host-coverage.mjs`");
    process.exit(1);
  }
  log(`checked: ${current.union.hosts.toLocaleString("en-US")} hosts across ${current.sources.length} sources on ${current.at}; census ${current.census.hosts.toLocaleString("en-US")}; ${current.union.hostsOutsideCensus.toLocaleString("en-US")} outside`);
  process.exit(0);
}

const pretty = `${JSON.stringify(next, null, 2)}\n`;
const before = readFileSync(GENERATED, "utf8");
if (pretty !== before) {
  writeFileSync(GENERATED, pretty);
  log(
    `updated: ${next.union.hosts.toLocaleString("en-US")} hosts across ${next.sources.length} sources on ${next.at} · census ${next.census.hosts.toLocaleString("en-US")} · ${next.union.hostsOutsideCensus.toLocaleString("en-US")} outside` +
      (updatedIds.length > 0 ? ` (refreshed ${updatedIds.join(", ")})` : ""),
  );
} else {
  log(`unchanged: ${next.union.hosts.toLocaleString("en-US")} hosts across ${next.sources.length} sources on ${next.at}`);
}

#!/usr/bin/env node
/**
 * Build the 402board route catalogue from the dated tools atlas (#1291).
 *
 * The board ranks hosts; a seller's catalogue is the routes it publishes. `/work/ops/docs/state/tools-atlas.jsonl`
 * holds 2,350 origin entries (1,237 distinct hostnames, 399,638 route entries at the 2026-11-29 snapshot), each route
 * carrying method, path, quoted price and description. This generator turns that file into:
 *
 *   apps/console/src/lib/board-routes.generated.json      — the manifest: totals, source file and date, every origin
 *                                                           entry and every host's published-route count.
 *   apps/console/src/lib/board-route-hosts.generated.json — just the atlas hostnames, so a page that only asks
 *                                                           "does this host have a published-route page?" does not
 *                                                           parse the full manifest.
 *   apps/console/public/board-routes/shard-NN.json.gz     — the browsable route rows, sharded so a host page loads
 *                                                           one small file and the search page loads them all.
 *
 * A route is what the host **published**; it is not a live check and not a settled transfer. The manifest's copy and
 * the pages repeat that, and `source` carries the file and date every row names.
 *
 * Exact duplicate route rows (same host, method, path, price and description, repeated in the atlas's two crawl
 * passes) are collapsed into one browsable row per host; `entries` keeps the atlas count so the page can state both
 * the 399,638 recorded entries and the distinct rows it searches.
 *
 *   node scripts/gen-board-routes.mjs            # write manifest and shards
 *   node scripts/gen-board-routes.mjs --check    # fail when the committed bytes are out of step with the atlas
 *
 * Exit 0 ok · 1 out of step · 2 unreadable/invalid input.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ATLAS = process.env.BOARD_ROUTES_ATLAS ?? "/work/ops/docs/state/tools-atlas.jsonl";
const MANIFEST = join(ROOT, "apps/console/src/lib/board-routes.generated.json");
const HOST_INDEX = join(ROOT, "apps/console/src/lib/board-route-hosts.generated.json");
const SHARD_DIR = join(ROOT, "apps/console/public/board-routes");
const CHECK = process.argv.includes("--check");

/** Distinct routes a shard may hold before the next host opens a new file. A host larger than the target gets its own shard. */
const SHARD_TARGET_ROUTES = 12_000;
const SOURCE_FILE = "ops/docs/state/tools-atlas.jsonl";

function fail(code, message) {
  console.error(`board-routes: ${message}`);
  process.exit(code);
}

if (!existsSync(ATLAS)) {
  if (CHECK) {
    console.log("board-routes: the atlas is not present in this environment — the committed routes are not re-derived here");
    process.exit(0);
  }
  fail(2, `no atlas at ${ATLAS} — refusing to write a route catalogue with no input`);
}

let raw;
try {
  raw = readFileSync(ATLAS, "utf8");
} catch (error) {
  fail(2, `cannot read the atlas — ${error instanceof Error ? error.message : String(error)}`);
}

const lines = raw.split("\n").filter((line) => line.trim() !== "");
if (lines.length === 0) fail(2, "the atlas is empty");

const entries = [];
let routeEntries = 0;
for (const [index, line] of lines.entries()) {
  let row;
  try {
    row = JSON.parse(line);
  } catch (error) {
    fail(2, `atlas line ${index + 1} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof row.origin !== "string" || !Array.isArray(row.tools)) {
    fail(2, `atlas line ${index + 1} has no origin or tools array`);
  }
  let host;
  try {
    host = new URL(row.origin).hostname.toLowerCase();
  } catch {
    fail(2, `atlas line ${index + 1} has an origin that is not a URL: ${row.origin}`);
  }
  if (host === "") fail(2, `atlas line ${index + 1} has an origin with no host: ${row.origin}`);
  const at = typeof row.at === "string" ? row.at : "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(at)) fail(2, `atlas line ${index + 1} has no dated \`at\`: ${JSON.stringify(row.at)}`);

  const tools = [];
  for (const tool of row.tools) {
    /**
     * `method` can be null in the atlas (a route recovered from a manifest that names a path and price without an HTTP
     * verb); it stays null and the page says `not stated`, never an invented GET. Path and description must be strings.
     */
    if (
      (tool?.method !== null && typeof tool?.method !== "string") ||
      typeof tool?.path !== "string" ||
      (tool?.price !== null && typeof tool?.price !== "string") ||
      typeof tool?.desc !== "string"
    ) {
      fail(2, `atlas line ${index + 1} has a tool without method/path/price/desc fields: ${JSON.stringify(tool).slice(0, 120)}`);
    }
    tools.push([tool.method, tool.path, tool.price, tool.desc]);
  }
  routeEntries += tools.length;
  entries.push({
    origin: row.origin,
    host,
    at,
    date: at.slice(0, 10),
    sources: row.sources && typeof row.sources === "object" ? row.sources : {},
    toolCount: tools.length,
    tools,
  });
}

/** Hostname → merged route catalogue. Exact duplicate rows collapse; the atlas entry count is kept beside it. */
const hosts = new Map();
for (const entry of entries) {
  let host = hosts.get(entry.host);
  if (!host) {
    host = {
      host: entry.host,
      date: entry.date,
      at: entry.at,
      entryCount: 0,
      originSet: new Set(),
      routeEntryCount: 0,
      seen: new Set(),
      routes: [],
    };
    hosts.set(entry.host, host);
  }
  host.entryCount += 1;
  host.originSet.add(entry.origin);
  host.routeEntryCount += entry.toolCount;
  if (entry.at < host.at) host.at = entry.at;
  if (entry.date < host.date) host.date = entry.date;
  for (const tool of entry.tools) {
    const key = JSON.stringify(tool);
    if (host.seen.has(key)) continue;
    host.seen.add(key);
    host.routes.push(tool);
  }
}

const sortedHosts = [...hosts.values()].sort((a, b) => a.host.localeCompare(b.host));
for (const host of sortedHosts) {
  host.routes.sort(
    (a, b) =>
      a[1].localeCompare(b[1]) ||
      String(a[0]).localeCompare(String(b[0])) ||
      String(a[2]).localeCompare(String(b[2])) ||
      a[3].localeCompare(b[3]),
  );
}

/** Pack hosts in hostname order so the default search order is alphabetical; a host larger than the target owns a shard. */
const shardHosts = [];
let current = [];
let currentRoutes = 0;
for (const host of sortedHosts) {
  const count = host.routes.length;
  if (current.length > 0 && (currentRoutes + count > SHARD_TARGET_ROUTES || count > SHARD_TARGET_ROUTES)) {
    shardHosts.push(current);
    current = [];
    currentRoutes = 0;
  }
  current.push(host);
  currentRoutes += count;
}
if (current.length > 0) shardHosts.push(current);

const shardNames = shardHosts.map((_, index) => `shard-${String(index).padStart(2, "0")}.json.gz`);
const shardFiles = new Map();
const hostShard = new Map();
for (const [index, group] of shardHosts.entries()) {
  const shardName = shardNames[index];
  const payload = group.map((host) => {
    hostShard.set(host.host, shardName);
    return {
      host: host.host,
      date: host.date,
      at: host.at,
      entryCount: host.entryCount,
      originCount: host.originSet.size,
      routeEntryCount: host.routeEntryCount,
      routes: host.routes,
    };
  });
  const text = JSON.stringify(payload);
  shardFiles.set(shardName, gzipSync(Buffer.from(text, "utf8"), { level: 6 }));
}

const dates = [...new Set(entries.map((entry) => entry.date))].sort();
const capturedOn = dates.at(-1);
if (!capturedOn) fail(2, "the atlas yielded no snapshot date");

const manifest = {
  schema: "paystage-board-routes/v1",
  source: {
    file: SOURCE_FILE,
    capturedOn,
    dates,
    reader: "scripts/gen-board-routes.mjs",
    definition:
      "Every route is what an atlas origin's own OpenAPI or manifest published on the snapshot date. A published route is not a live check, not an HTTP call and not a settled transfer; settlements are measured separately on the board.",
  },
  totals: {
    originEntries: entries.length,
    originUrls: new Set(entries.map((entry) => entry.origin)).size,
    hosts: sortedHosts.length,
    routeEntries,
    distinctRoutes: sortedHosts.reduce((total, host) => total + host.routes.length, 0),
    shards: shardNames.length,
  },
  shards: shardNames,
  hosts: sortedHosts.map((host) => ({
    host: host.host,
    routeCount: host.routes.length,
    routeEntryCount: host.routeEntryCount,
    entryCount: host.entryCount,
    originCount: host.originSet.size,
    date: host.date,
    shard: hostShard.get(host.host),
  })),
  origins: entries
    .map((entry) => ({
      origin: entry.origin,
      host: entry.host,
      at: entry.at,
      date: entry.date,
      sources: entry.sources,
      toolCount: entry.toolCount,
      shard: hostShard.get(entry.host),
    }))
    .sort((a, b) => a.origin.localeCompare(b.origin) || a.at.localeCompare(b.at)),
};

const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
const hostIndexText = `${JSON.stringify(sortedHosts.map((host) => host.host), null, 2)}\n`;

if (CHECK) {
  const drift = [];
  if (!existsSync(MANIFEST)) drift.push("board-routes.generated.json is missing");
  else if (readFileSync(MANIFEST, "utf8") !== manifestText) drift.push("board-routes.generated.json differs from the atlas");
  if (!existsSync(HOST_INDEX)) drift.push("board-route-hosts.generated.json is missing");
  else if (readFileSync(HOST_INDEX, "utf8") !== hostIndexText) drift.push("board-route-hosts.generated.json differs from the atlas");
  if (!existsSync(SHARD_DIR)) drift.push("public/board-routes is missing");
  else {
    const present = new Set(readdirSync(SHARD_DIR).filter((name) => name.endsWith(".json.gz")));
    for (const [name, bytes] of shardFiles) {
      if (!present.has(name)) {
        drift.push(`public/board-routes/${name} is missing`);
        continue;
      }
      if (!readFileSync(join(SHARD_DIR, name)).equals(bytes)) drift.push(`public/board-routes/${name} differs from the atlas`);
    }
    for (const name of present) {
      if (!shardFiles.has(name)) drift.push(`public/board-routes/${name} is not in the manifest`);
    }
  }
  if (drift.length > 0) {
    console.error(`board-routes: ${drift.length} file(s) out of step — run node scripts/gen-board-routes.mjs`);
    for (const item of drift.slice(0, 20)) console.error(`  ${item}`);
    process.exit(1);
  }
  console.log(
    `board-routes: in step — ${manifest.totals.routeEntries.toLocaleString("en-US")} route entries, ` +
      `${manifest.totals.distinctRoutes.toLocaleString("en-US")} distinct routes across ${manifest.totals.hosts.toLocaleString("en-US")} hostnames in ${manifest.totals.shards} shard(s)`,
  );
  process.exit(0);
}

mkdirSync(SHARD_DIR, { recursive: true });
for (const name of readdirSync(SHARD_DIR)) {
  if (name.endsWith(".json.gz")) rmSync(join(SHARD_DIR, name));
}
for (const [name, bytes] of shardFiles) writeFileSync(join(SHARD_DIR, name), bytes);
writeFileSync(MANIFEST, manifestText);
writeFileSync(HOST_INDEX, hostIndexText);
console.log(
  `board-routes: wrote ${manifest.totals.routeEntries.toLocaleString("en-US")} route entries, ` +
    `${manifest.totals.distinctRoutes.toLocaleString("en-US")} distinct routes across ${manifest.totals.hosts.toLocaleString("en-US")} hostnames in ${manifest.totals.shards} shard(s)`,
);

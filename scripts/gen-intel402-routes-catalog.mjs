#!/usr/bin/env node
/**
 * Build the intel402 routes catalogue from the tools atlas (#1291).
 *
 * One static JSON file, `apps/intel402/data/routes-catalog.json`, holds every route
 * the 2026-11-29 tools atlas published — 399,638 rows across 1,237 hosts — so the
 * `/routes` and `/x402helper.xyz` pages can search and filter without a backend.
 *
 * Each row carries the source the atlas recorded for it (`openapi` or `mcp` today) and
 * the atlas date, so a route row names its source file and date.
 *
 *   node scripts/gen-intel402-routes-catalog.mjs            # write
 *   node scripts/gen-intel402-routes-catalog.mjs --check    # exit 1 when committed copy is stale
 *
 * The loader reads `/work/ops/docs/state/tools-atlas.jsonl` in production. When that
 * path is not mounted (CI, fresh worktree), the script falls back to
 * `scripts/fixtures/tools-atlas.jsonl` — a snapshot copy committed to this repo so the
 * lane can build the pages without the ops tree. The `--check` path validates the
 * committed catalogue's own invariants when neither source is available.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/intel402/data/routes-catalog.json");
const SOURCE = process.env.PAYSTAGE_TOOLS_ATLAS ?? "/work/ops/docs/state/tools-atlas.jsonl";
const FIXTURE = join(ROOT, "scripts/fixtures/tools-atlas.jsonl.gz");
const CHECK = process.argv.includes("--check");

const ATLAS_DATE = "2026-11-29";
const ATLAS_ROUTES = 399638;
const ATLAS_HOSTS = 1237;
const X402HELPER_ROUTES = 36105;

const read = (path) => {
  if (!existsSync(path)) throw new Error(`missing ${path}`);
  if (path.endsWith(".gz")) {
    return gunzipSync(readFileSync(path)).toString("utf8");
  }
  return readFileSync(path, "utf8");
};

function normaliseHost(raw) {
  let value = String(raw ?? "").trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.split(":")[0] ?? "";
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) ? value : null;
}

function fold() {
  const source = existsSync(SOURCE) ? SOURCE : FIXTURE;
  const text = read(source);
  const entries = text.split("\n").filter((l) => l.trim().length > 0).map((l) => JSON.parse(l));

  const byHost = new Map();
  let totalRoutes = 0;

  for (const entry of entries) {
    const host = normaliseHost(entry.origin);
    if (!host) continue;
    let agg = byHost.get(host);
    if (!agg) {
      agg = { routes: [], sources: {}, date: "" };
      byHost.set(host, agg);
    }
    const at = typeof entry.at === "string" ? entry.at.slice(0, 10) : ATLAS_DATE;
    if (at > agg.date) agg.date = at;
    for (const [surface, count] of Object.entries(entry.sources ?? {})) {
      agg.sources[surface] = Math.max(agg.sources[surface] ?? 0, count);
    }
    const tools = Array.isArray(entry.tools) ? entry.tools : [];
    totalRoutes += tools.length;
    for (const tool of tools) {
      const method = String(tool.method ?? "").toUpperCase();
      const path = String(tool.path ?? "");
      const key = `${method} ${path}`;
      if (agg.seen && agg.seen.has(key)) continue; // dedup across all entries for this host (same as foldAtlas)
      if (!agg.seen) agg.seen = new Set();
      agg.seen.add(key);
      const priceRaw = tool.price;
      let price = null;
      if (typeof priceRaw === "number" && Number.isFinite(priceRaw)) {
        price = Math.round(priceRaw * 1_000_000) / 1_000_000;
      } else if (typeof priceRaw === "string") {
        const n = Number(priceRaw);
        if (Number.isFinite(n)) price = Math.round(n * 1_000_000) / 1_000_000;
      }
      const desc = typeof tool.desc === "string" ? tool.desc : "";
      agg.routes.push({ method, path, price, desc, source: Object.keys(entry.sources ?? {}).join(",") || "openapi", date: at });
    }
  }

  // Sort routes within each host: priced first (by price asc), then unpriced (by path).
  for (const agg of byHost.values()) {
    agg.routes.sort((a, b) => {
      const aP = a.price !== null ? 0 : 1;
      const bP = b.price !== null ? 0 : 1;
      if (aP !== bP) return aP - bP;
      if (a.price !== null && b.price !== null) return a.price - b.price;
      return a.path.localeCompare(b.path) || a.method.localeCompare(b.method);
    });
  }

  const hosts = {};
  for (const [host, agg] of byHost) {
    hosts[host] = {
      routes: agg.routes,
      route_count: agg.routes.length,
      as_of: agg.date || ATLAS_DATE,
      sources: agg.sources,
    };
  }

  return {
    atlas_date: ATLAS_DATE,
    atlas_source: existsSync(SOURCE) ? SOURCE : FIXTURE,
    total_routes: totalRoutes,
    hosts,
  };
}

function validate(catalog) {
  const problems = [];
  if (catalog.total_routes !== ATLAS_ROUTES)
    problems.push(`total_routes ${catalog.total_routes} != ${ATLAS_ROUTES}`);
  const hostCount = Object.keys(catalog.hosts).length;
  if (hostCount !== ATLAS_HOSTS) problems.push(`hosts ${hostCount} != ${ATLAS_HOSTS}`);
  const helper = catalog.hosts["x402helper.xyz"];
  if (!helper) problems.push("x402helper.xyz missing");
  else if (helper.route_count !== X402HELPER_ROUTES)
    problems.push(`x402helper.route_count ${helper.route_count} != ${X402HELPER_ROUTES}`);
  else if (helper.as_of !== ATLAS_DATE)
    problems.push(`x402helper.as_of ${helper.as_of} != ${ATLAS_DATE}`);
  return problems;
}

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("intel402-routes-catalog: no committed catalogue — run node scripts/gen-intel402-routes-catalog.mjs");
    process.exit(1);
  }
  const committed = JSON.parse(read(OUT));
  const problems = validate(committed);
  if (problems.length > 0) {
    console.error("intel402-routes-catalog: FAIL");
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  if (!existsSync(SOURCE) && !existsSync(FIXTURE)) {
    console.log(`intel402-routes-catalog: atlas not mounted — validated committed catalogue (${committed.total_routes} routes, ${Object.keys(committed.hosts).length} hosts, x402helper.xyz ${committed.hosts["x402helper.xyz"].route_count} routes)`);
    process.exit(0);
  }
  const rebuilt = fold();
  const rebuiltProblems = validate(rebuilt);
  if (rebuiltProblems.length > 0) {
    console.error("intel402-routes-catalog: derived catalogue failed validation");
    for (const p of rebuiltProblems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const same = JSON.stringify(rebuilt) === JSON.stringify(committed);
  if (!same) {
    console.error("intel402-routes-catalog: committed catalogue is out of date — run node scripts/gen-intel402-routes-catalog.mjs");
    process.exit(1);
  }
  console.log(`intel402-routes-catalog: current — ${rebuilt.total_routes.toLocaleString("en-US")} routes across ${Object.keys(rebuilt.hosts).length} hosts, x402helper.xyz ${rebuilt.hosts["x402helper.xyz"].route_count} routes at ${rebuilt.hosts["x402helper.xyz"].as_of}`);
  process.exit(0);
}

const catalog = fold();
const problems = validate(catalog);
if (problems.length > 0) {
  console.error("intel402-routes-catalog: derived catalogue failed validation");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
writeFileSync(OUT, JSON.stringify(catalog, null, 2) + "\n");
console.log(`intel402-routes-catalog: wrote ${OUT.replace(ROOT, "")} — ${catalog.total_routes.toLocaleString("en-US")} routes across ${Object.keys(catalog.hosts).length} hosts, x402helper.xyz ${catalog.hosts["x402helper.xyz"].route_count} routes at ${catalog.hosts["x402helper.xyz"].as_of}`);

// A compact per-host file for the x402helper.xyz browsable route list page.
const X402HELPER_OUT = join(ROOT, "apps/intel402/data/x402helper-routes.json");
const helper = catalog.hosts["x402helper.xyz"];
if (helper) {
  writeFileSync(X402HELPER_OUT, JSON.stringify(helper, null, 2) + "\n");
  console.log(`intel402-routes-catalog: wrote ${X402HELPER_OUT.replace(ROOT, "")} — ${helper.route_count} routes for x402helper.xyz`);
}

// A host directory: sorted host entries with aggregate info for the /routes index page.
const DIR_OUT = join(ROOT, "apps/intel402/data/routes-directory.json");
const directory = Object.entries(catalog.hosts)
  .map(([host, info]) => ({
    host,
    route_count: info.route_count,
    as_of: info.as_of,
    sources: info.sources,
    priced_routes: info.routes.filter((r) => r.price !== null).length,
  }))
  .sort((a, b) => b.route_count - a.route_count);
writeFileSync(DIR_OUT, JSON.stringify({ atlas_date: catalog.atlas_date, total_routes: catalog.total_routes, hosts: directory }, null, 2) + "\n");
console.log(`intel402-routes-catalog: wrote ${DIR_OUT.replace(ROOT, "")} — ${directory.length} hosts sorted by route count`);

#!/usr/bin/env node
/**
 * #1293's guard: the MCP x402 superset is readable, complete and published on 402board.
 *
 * The list is a dated snapshot made from four sources: host manifests, the official MCP registry, CDP + Circle
 * discovery items with type=mcp, and the tools atlas's MCP tools. Each source has its own committed artifact; an
 * unreadable source is a hard exit 2, never an empty list. The check also re-derives every count and overlap from
 * the rows, requires x402helper's 7 tools and the official-registry x402 servers, and verifies the page is wired
 * into the 402board inventory and host rewrites.
 *
 *   node scripts/check-mcp-x402-superset.mjs
 *   node scripts/check-mcp-x402-superset.mjs --live   # also re-fetch the network sources and fail exit 2 if one is unreadable
 *
 * Exit 0 every source readable and the published list agrees · 1 a content/publication problem · 2 a source is unreadable.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_ROOT = join(ROOT, "data/mcp-x402-superset");
const LIB = join(ROOT, "apps/console/src/lib/mcp-x402-superset.generated.json");
const PAGE = "apps/console/src/app/board-site/mcp/page.tsx";
const INVENTORY = join(ROOT, "apps/console/src/lib/board-site.json");
const NEXT_CONFIG = join(ROOT, "apps/console/next.config.ts");

/** The four sources named by the row, split into the five artifacts they produce (CDP and Circle are separate indexes). */
export const SOURCE_FILES = {
  "host-manifests": "host-manifests.json",
  "mcp-registry": "official-registry.json",
  "cdp-discovery": "cdp-discovery.json",
  "circle-discovery": "circle-discovery.json",
  "tools-atlas": "tools-atlas.json",
};
const REQUIRED_IDS = Object.keys(SOURCE_FILES);

export function latestDateDir(root = ROOT) {
  const dir = join(root, "data/mcp-x402-superset");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`snapshot directory missing at ${dir}`);
  const dates = readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();
  if (dates.length === 0) throw new Error(`no dated snapshot under ${dir}`);
  return { dir: join(dir, dates[dates.length - 1]), date: dates[dates.length - 1] };
}

/** Read one source artifact; throws with "source <id> unreadable — ..." when it cannot be read. */
export function readSource(dir, id) {
  const file = SOURCE_FILES[id];
  const full = join(dir, file);
  if (!existsSync(full)) throw new Error(`source ${id} unreadable — missing ${file}`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(full, "utf8"));
  } catch (error) {
    throw new Error(`source ${id} unreadable — ${file} is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.endpoints)) {
    throw new Error(`source ${id} unreadable — ${file} has no endpoints array`);
  }
  if (parsed.readable !== true) throw new Error(`source ${id} unreadable — ${file} is not marked readable`);
  return parsed;
}

export function loadSnapshot(root = ROOT) {
  const envDir = process.env.MCP_SUPERSET_DIR;
  const found = envDir ? { dir: resolve(envDir), date: null } : latestDateDir(root);
  const { dir } = found;
  const sources = {};
  for (const id of REQUIRED_IDS) sources[id] = readSource(dir, id);
  const indexPath = join(dir, "index.json");
  if (!existsSync(indexPath)) throw new Error(`index unreadable — missing ${indexPath}`);
  let index;
  try {
    index = JSON.parse(readFileSync(indexPath, "utf8"));
  } catch (error) {
    throw new Error(`index unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  const date = found.date ?? index.measuredAt ?? dir.split("/").pop();
  return { dir, date, sources, index };
}

export function evaluate({ dir, date, sources, index }, root = ROOT) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!index || !Array.isArray(index.rows)) return ["index.json has no rows array"];
  if (index.measuredAt !== date) fail(`index measuredAt ${index.measuredAt} does not match snapshot date ${date}`);
  if (!Array.isArray(index.sources)) {
    fail("index has no sources array");
    return problems;
  }
  const listed = new Set(index.sources.map((s) => s.id));
  for (const id of REQUIRED_IDS) {
    if (!listed.has(id)) fail(`source ${id} is missing from index.sources`);
  }

  // Per-row shape and URL uniqueness.
  const byUrl = new Map();
  const ids = new Set();
  for (const row of index.rows) {
    if (!row || typeof row !== "object") {
      fail("a row is not an object");
      continue;
    }
    for (const key of ["server", "url", "transport", "date", "source"]) {
      if (row[key] == null || row[key] === "") fail(`row ${row.id ?? "?"} is missing ${key}`);
    }
    for (const key of ["payTo", "amount", "network", "price", "priceUsd"]) {
      if (!(key in row)) fail(`row ${row.id ?? "?"} is missing the ${key} field`);
    }
    if (!Array.isArray(row.sources) || row.sources.length === 0) fail(`row ${row.id ?? row.url} has no sources`);
    if (!Array.isArray(row.accepts)) fail(`row ${row.id ?? row.url} has no accepts array`);
    if (byUrl.has(row.url)) fail(`duplicate endpoint URL in rows: ${row.url}`);
    byUrl.set(row.url, row);
    if (row.called === true) ids.add(row.url);
  }

  // Counts and overlap re-derived from rows.
  const rowCount = index.rows.length;
  if (index.counts?.totalRows !== rowCount) fail(`counts.totalRows ${index.counts?.totalRows} ≠ ${rowCount} rows`);
  const called = index.rows.filter((r) => r.called === true).length;
  if (index.counts?.called !== called) fail(`counts.called ${index.counts?.called} ≠ ${called}`);
  const multi = index.rows.filter((r) => (r.sources?.length ?? 0) > 1).length;
  if (index.counts?.multiSourceRows !== multi) fail(`counts.multiSourceRows ${index.counts?.multiSourceRows} ≠ ${multi}`);
  for (const id of REQUIRED_IDS) {
    const expected = index.rows.filter((r) => r.sources?.includes(id)).length;
    const actual = index.bySource?.[id]?.uniqueRowsInSuperset;
    if (actual !== expected) fail(`bySource.${id}.uniqueRowsInSuperset ${actual} ≠ ${expected}`);
    if (index.bySource?.[id]?.sourceRows !== sources[id].endpoints.length) {
      fail(`bySource.${id}.sourceRows ${index.bySource?.[id]?.sourceRows} ≠ ${sources[id].endpoints.length} listed endpoints`);
    }
  }
  const combo = new Map();
  for (const row of index.rows) {
    if ((row.sources?.length ?? 0) < 2) continue;
    const key = [...row.sources].sort().join(" + ");
    combo.set(key, (combo.get(key) ?? 0) + 1);
  }
  const canonicalCombo = (entry) =>
    `${entry.count}:${[...(entry.sources ?? [])].sort().join("+")}`;
  const derivedOverlap = [...combo.entries()].map(([sourcesKey, count]) => ({
    sources: sourcesKey.split(" + "),
    count,
  }));
  const derivedKeys = derivedOverlap.map(canonicalCombo).sort();
  const listedKeys = (index.overlap?.byCombo ?? []).map(canonicalCombo).sort();
  if (JSON.stringify(derivedKeys) !== JSON.stringify(listedKeys)) {
    fail("overlap.byCombo does not re-derive from the rows");
  }

  // Every endpoint listed by a source is in the deduped list, with that source attached.
  for (const id of REQUIRED_IDS) {
    const source = sources[id];
    for (const endpoint of source.endpoints) {
      const row = byUrl.get(endpoint.url);
      if (!row) fail(`source ${id} endpoint is absent from the list: ${endpoint.url}`);
      else if (!row.sources.includes(id)) fail(`row ${endpoint.url} does not name source ${id}`);
    }
  }

  // The confirms named in the done-when.
  const helperRow = index.rows.find((r) => r.url === "https://x402helper.xyz/mcp");
  if (!helperRow) fail("x402helper's MCP endpoint https://x402helper.xyz/mcp is not in the list");
  else {
    if (!Array.isArray(helperRow.tools) || helperRow.tools.length !== 7) {
      fail(`x402helper row should carry its 7 MCP tools, found ${Array.isArray(helperRow.tools) ? helperRow.tools.length : "none"}`);
    }
    for (const name of ["search_endpoints", "call_endpoint"]) {
      if (!(helperRow.tools ?? []).includes(name)) fail(`x402helper tool ${name} is missing from its row`);
    }
    if (index.highlights?.x402helper?.toolCount !== 7) fail("highlights.x402helper.toolCount is not 7");
  }
  const registry = sources["mcp-registry"];
  if (!(registry.latestServers > 0)) fail("official registry source has no latest servers");
  if (registry.endpoints.length === 0) fail("official registry source lists no endpoints");
  for (const example of ["ai.firmbrain/x402-services", "ai.lattiq/x402-trading-signals", "ai.tensorfeed/x402-base-mcp"]) {
    if (!index.rows.some((r) => r.server === example)) fail(`official-registry server ${example} is not in the list`);
  }
  if (sources["host-manifests"].population?.hosts <= 0) fail("host manifests source has no probed hosts");
  if (sources["host-manifests"].counts?.hostsProbed <= 0) fail("host manifests source has no hostsProbed count");
  if (typeof sources["cdp-discovery"].paginationTotal !== "number") fail("cdp-discovery pagination total is unreadable");
  if (typeof sources["circle-discovery"].paginationTotal !== "number") fail("circle-discovery pagination total is unreadable");
  if (sources["tools-atlas"].mcpOrigins <= 0) fail("tools-atlas has no MCP origins");

  // The published page and its wiring on 402board.
  const pagePath = join(root, PAGE);
  if (!existsSync(pagePath)) fail(`published page is missing: ${PAGE}`);
  else {
    const source = readFileSync(pagePath, "utf8");
    if (!source.includes("mcp-x402-superset.generated")) fail("the /mcp page does not read the generated snapshot");
    if (!/x402helper/i.test(source)) fail("the /mcp page does not render the x402helper highlight");
    if (!/boardUrl\(/.test(source)) fail("the /mcp page does not declare a canonical boardUrl()");
  }
  try {
    const inventory = JSON.parse(readFileSync(join(root, "apps/console/src/lib/board-site.json"), "utf8"));
    if (!inventory.pages.some((p) => p.path === "/mcp")) fail("board-site.json does not declare the /mcp page");
  } catch (error) {
    fail(`board-site.json is unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const config = readFileSync(join(root, "apps/console/next.config.ts"), "utf8");
    if (!config.includes('boardRewrite("/mcp"')) fail('next.config.ts has no 402board.com rewrite for "/mcp"');
  } catch (error) {
    fail(`next.config.ts is unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  const libPath = join(root, "apps/console/src/lib/mcp-x402-superset.generated.json");
  if (!existsSync(libPath)) fail("apps/console/src/lib/mcp-x402-superset.generated.json is missing");
  else {
    try {
      if (readFileSync(libPath, "utf8") !== readFileSync(join(dir, "index.json"), "utf8")) {
        fail("the console snapshot differs from data/mcp-x402-superset/<date>/index.json — run the generator");
      }
    } catch (error) {
      fail(`the console snapshot is unreadable — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

async function liveCheck() {
  const checks = [
    ["mcp-registry", async () => {
      const res = await fetch("https://registry.modelcontextprotocol.io/v0/servers?search=x402&limit=1", {
        headers: { accept: "application/json", "user-agent": "PayStage-check/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body.servers)) throw new Error("no servers array");
    }],
    ["cdp-discovery", async () => {
      const res = await fetch("https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?type=mcp&limit=1", {
        headers: { accept: "application/json", "user-agent": "PayStage-check/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body.items)) throw new Error("no items array");
    }],
    ["circle-discovery", async () => {
      const res = await fetch("https://api.circle.com/v2/x402/discovery/resources?type=mcp&limit=1", {
        headers: { accept: "application/json", "user-agent": "PayStage-check/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body.items)) throw new Error("no items array");
    }],
    ["tools-atlas", async () => {
      const path = process.env.MCP_SUPERSET_ATLAS ?? "/work/ops/docs/state/tools-atlas.jsonl";
      if (!existsSync(path)) throw new Error(`missing ${path}`);
      const text = readFileSync(path, "utf8");
      if (!text.trim()) throw new Error("empty atlas");
    }],
  ];
  let failed = false;
  for (const [id, run] of checks) {
    try {
      await run();
      console.log(`mcp-x402-superset live: ${id} readable`);
    } catch (error) {
      console.error(`mcp-x402-superset live: source ${id} unreadable — ${error instanceof Error ? error.message : String(error)}`);
      failed = true;
    }
  }
  if (failed) process.exit(2);
}

export async function main() {
  const live = process.argv.includes("--live");
  if (live) await liveCheck();
  let snapshot;
  try {
    snapshot = loadSnapshot(ROOT);
  } catch (error) {
    console.error(`check-mcp-x402-superset: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const problems = evaluate(snapshot, ROOT);
  if (problems.length > 0) {
    console.error("check-mcp-x402-superset: FAIL");
    for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
    if (problems.length > 40) console.error(`  … and ${problems.length - 40} more`);
    process.exit(1);
  }
  console.log(
    `check-mcp-x402-superset: ok — ${snapshot.index.rows.length} endpoint(s) over ${REQUIRED_IDS.length} source artifacts, measured ${snapshot.date}; ${snapshot.index.counts.multiSourceRows} overlap, ${snapshot.index.counts.called} called, x402helper's 7 tools and the official-registry servers present`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}

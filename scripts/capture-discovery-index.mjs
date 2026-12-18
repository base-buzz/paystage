#!/usr/bin/env node
/**
 * Capture every page of the Coinbase CDP and Circle discovery indexes into a dated snapshot,
 * a series line and the board summary.
 *
 *   node scripts/capture-discovery-index.mjs                 # live capture (polite, budgeted)
 *   node scripts/capture-discovery-index.mjs --dry           # walk and verify, write nothing
 *   node scripts/capture-discovery-index.mjs --date 2026-12-15 --delay-ms 250 --max-requests 120
 *
 * A partial page, a moving total, an unreachable page or a walk that would exceed the request
 * budget fails the **run** with a named error and stores no snapshot. Only a walk where every
 * page matched `pagination.total` writes anything.
 *
 * The walk uses the endpoints' largest accepted page sizes (CDP 1000, Circle 200 — measured
 * 2026-12-15), so the whole capture is tens of page requests, never one request per resource.
 * `--delay-ms` pauses between pages and `--max-requests` is a hard shared budget across both
 * indexes. Exit 0 wrote · 1 a pager/budget failure · 2 unusable input.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  INDEX_CONFIG,
  INDEX_IDS,
  RequestBudgetError,
  buildDiscoverySnapshot,
  censusFromInputs,
  deriveSummaryFromSnapshot,
  seriesLineFromSummary,
  walkDiscoveryIndex,
} from "./lib/discovery-index.mjs";
import { assertFetched, fetchRecorded } from "./lib/fetch-recording.mjs";
import { writeProvenArtefact, snapshotEnvelope } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(name);

const date = flag("--date") ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error("capture-discovery-index: --date must be YYYY-MM-DD");
  process.exit(2);
}
const dry = has("--dry");
const maxRequests = Number(flag("--max-requests") ?? "120");
const delayMs = Number(flag("--delay-ms") ?? "200");
if (!Number.isInteger(maxRequests) || maxRequests < 2) {
  console.error("capture-discovery-index: --max-requests must be an integer >= 2");
  process.exit(2);
}
if (!Number.isFinite(delayMs) || delayMs < 0) {
  console.error("capture-discovery-index: --delay-ms must be a number >= 0");
  process.exit(2);
}

const SNAPSHOT = resolve(flag("--snapshot-out") ?? join(ROOT, "data/discovery-index", `${date}.json.gz`));
const GENERATED = resolve(flag("--generated-out") ?? join(ROOT, "apps/console/src/lib/discovery-index.generated.json"));
const SERIES = resolve(flag("--series-out") ?? join(ROOT, "apps/console/src/lib/discovery-index.series.jsonl"));
const MARKET_SERIES = resolve(
  flag("--market-series") ?? join(ROOT, "apps/console/src/lib/market-observatory.source.json"),
);
function newestDated(dir, pattern) {
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => pattern.test(name))
        .sort()
    : [];
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}
const CENSUS_HOSTS = resolve(
  flag("--census-hosts") ??
    newestDated(join(ROOT, "data/discovery-index"), /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/) ??
    join(ROOT, "data/discovery-index/census-hosts-2026-12-15.json"),
);
const CENSUS_PAYEES = resolve(
  flag("--census-payees") ??
    newestDated(join(ROOT, "data/discovery-index"), /^census-payees-\d{4}-\d{2}-\d{2}\.json$/) ??
    join(ROOT, "data/discovery-index/census-payees-2026-12-13.json"),
);

const USER_AGENT = "paystage-discovery-index/1 (+https://paystage.xyz)";

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`capture-discovery-index: unreadable ${label} at ${path} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const providers = readJson(CENSUS_HOSTS, "host census");
const payees = readJson(CENSUS_PAYEES, "payee census");
const census = censusFromInputs({
  providers,
  payees,
  hostSource: relative(ROOT, CENSUS_HOSTS),
  payeeSource: relative(ROOT, CENSUS_PAYEES),
});
if (census.hosts.size === 0 || census.payees.size === 0) {
  console.error("capture-discovery-index: the census has no hosts or no payees — refusing a join without a denominator");
  process.exit(2);
}

/** One page reader through the shared recorder, so any failure carries status and byte count. */
async function fetchJson(url, { index }) {
  const result = await fetchRecorded(url, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    timeoutMs: 30_000,
    attempts: 4,
    retryDelayMs: 1_000,
    parse: (text) => JSON.parse(text),
    isEmpty: (parsed) => parsed === null || typeof parsed !== "object",
  });
  assertFetched(result, `capture-discovery-index ${index} ${url}`);
  return result.parsed;
}

const budget = { used: 0, max: maxRequests };
const fetchedAt = new Date().toISOString();
const walks = {};
try {
  for (const id of INDEX_IDS) {
    const walk = await walkDiscoveryIndex({
      index: id,
      fetchJson,
      budget,
      delayMs,
      pageSize: INDEX_CONFIG[id].pageSize,
    });
    walks[id] = walk;
    console.error(
      `capture-discovery-index: ${id} verified — ${walk.rawRows.length.toLocaleString("en-US")} of ${walk.total.toLocaleString("en-US")} rows in ${walk.pages.length} page(s)`,
    );
  }
} catch (error) {
  if (error instanceof RequestBudgetError) {
    console.error(`capture-discovery-index: ${error.message}`);
    process.exit(1);
  }
  console.error(`capture-discovery-index: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (budget.used > budget.max) {
  console.error(`capture-discovery-index: request budget exceeded (${budget.used} > ${budget.max})`);
  process.exit(1);
}

let snapshot;
try {
  snapshot = buildDiscoverySnapshot({ at: date, fetchedAt, walks, census });
  // Re-derive through the published-proof writer once, so the snapshot carries the same four
  // proof fields every other stored snapshot does (at/sourceTotal/fetched/complete).
  const envelope = snapshotEnvelope({
    at: snapshot.at,
    source: snapshot.source,
    sourceTotal: snapshot.sourceTotal,
    fetched: snapshot.fetched,
    rows: snapshot.rows,
  });
  snapshot = { ...snapshot, ...envelope, schema: snapshot.schema, rows: snapshot.rows };
} catch (error) {
  console.error(`capture-discovery-index: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const summary = deriveSummaryFromSnapshot(snapshot, census);
summary.generatedAt = new Date().toISOString();
summary.requests = { total: budget.used, budget: budget.max, delayMs };
summary.census = { ...summary.census, at: snapshot.census.at, hostAt: census.hostAt, payeeAt: census.payeeAt };

if (dry) {
  console.error(
    `capture-discovery-index: dry — CDP ${summary.indexes.cdp.resources.toLocaleString("en-US")} resources / ${summary.indexes.cdp.hosts.toLocaleString("en-US")} hosts / ${summary.indexes.cdp.payees.toLocaleString("en-US")} payees; ` +
      `Circle ${summary.indexes.circle.resources.toLocaleString("en-US")} / ${summary.indexes.circle.hosts.toLocaleString("en-US")} / ${summary.indexes.circle.payees.toLocaleString("en-US")}; ` +
      `${budget.used} request(s) of ${budget.max}`,
  );
  process.exit(0);
}

/** Atomic write: a failed write leaves any previous snapshot intact. */
function writeAtomic(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, bytes);
  renameSync(temporary, path);
}

const snapshotText = `${JSON.stringify(snapshot)}\n`;
const snapshotGz = gzipSync(Buffer.from(snapshotText, "utf8"), { level: 9 });
writeAtomic(SNAPSHOT, snapshotGz);

summary.snapshot = {
  path: relative(ROOT, SNAPSHOT),
  sha256: createHash("sha256").update(snapshotText).digest("hex"),
  fileSha256: createHash("sha256").update(snapshotGz).digest("hex"),
  bytes: snapshotGz.length,
};

writeProvenArtefact({
  path: GENERATED,
  payload: summary,
  at: snapshot.at,
  sourceTotal: snapshot.sourceTotal,
  fetched: snapshot.fetched,
  label: "discovery-index",
});

const line = seriesLineFromSummary(summary);
const seriesLines = existsSync(SERIES)
  ? readFileSync(SERIES, "utf8")
      .split("\n")
      .filter((entry) => entry.trim() !== "")
      .map((entry) => JSON.parse(entry))
  : [];
const byDate = new Map(seriesLines.map((entry) => [entry.at, entry]));
byDate.set(line.at, line);
const ordered = [...byDate.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
writeAtomic(SERIES, Buffer.from(`${ordered.map((entry) => JSON.stringify(entry)).join("\n")}\n`, "utf8"));

/**
 * The market series carries the two index counts beside the observatory's providers/payers/transfers
 * for the same day. If the market series has no row for this date, the discovery series still has
 * the line and this step says so rather than inventing a provider row.
 */
let marketEmbedded = false;
if (existsSync(MARKET_SERIES)) {
  const marketRows = readFileSync(MARKET_SERIES, "utf8")
    .split("\n")
    .filter((entry) => entry.trim() !== "")
    .map((entry) => JSON.parse(entry));
  // The market series carries the index counts on its latest row: same day when a row exists,
  // otherwise the newest row with the capture date named inside the embedded block.
  const target =
    marketRows.find((row) => row.at === date) ??
    [...marketRows].sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
  if (target) {
    target.discoveryIndex = {
      at: line.at,
      fetchedAt: line.fetchedAt,
      source: { cdp: INDEX_CONFIG.cdp.url, circle: INDEX_CONFIG.circle.url },
      cdp: line.cdp,
      circle: line.circle,
      census: line.census,
      overlap: line.overlap,
    };
    writeAtomic(
      MARKET_SERIES,
      Buffer.from(`${marketRows.map((row) => JSON.stringify(row)).join("\n")}\n`, "utf8"),
    );
    marketEmbedded = true;
  }
}

console.log(
  `capture-discovery-index: ${date} — CDP ${summary.indexes.cdp.resources.toLocaleString("en-US")} resources, ${summary.indexes.cdp.hosts.toLocaleString("en-US")} hosts, ${summary.indexes.cdp.payees.toLocaleString("en-US")} payees ` +
    `(reported ${summary.indexes.cdp.reportedTotal.toLocaleString("en-US")}); ` +
    `Circle ${summary.indexes.circle.resources.toLocaleString("en-US")} resources, ${summary.indexes.circle.hosts.toLocaleString("en-US")} hosts, ${summary.indexes.circle.payees.toLocaleString("en-US")} payees ` +
    `(reported ${summary.indexes.circle.reportedTotal.toLocaleString("en-US")}); ` +
    `${budget.used}/${budget.max} request(s); market series ${marketEmbedded ? "updated" : "has no row for this date"}`,
);

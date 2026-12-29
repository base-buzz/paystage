#!/usr/bin/env node
/**
 * Capture every page of x402-list.com's public service list into a dated snapshot, a series line
 * and the generated summary, joined to our census host list (#1298).
 *
 *   node scripts/capture-x402-list.mjs                  # live capture (every list page, paced)
 *   node scripts/capture-x402-list.mjs --dry            # walk and verify, write nothing
 *   node scripts/capture-x402-list.mjs --date 2026-12-15 --delay-ms 500 --max-requests 30
 *
 * A page that is short, a total that moves, a page count that disagrees, a changed licence or
 * attribution, a row missing one of the five list-exposed assessment families, or an unreachable
 * endpoint fails the **run** with a named error and stores no snapshot. Only a walk where every
 * page matched `meta.total` and the CC BY 4.0 provenance block writes anything. The capture reads
 * the list pages only; detail records (site/domain) are not fetched, so the metered quota is not
 * spent on them.
 *
 * Data: x402-list.com (CC BY 4.0) — https://x402-list.com/api/v1/services
 *
 * Exit 0 wrote · 1 fetch/pager/provenance failure (the source is unreachable or changed) ·
 * 2 unusable input.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  buildX402ListSnapshot,
  censusFromInputs,
  deriveSummaryFromSnapshot,
  seriesLineFromSummary,
  walkX402List,
  withOutsideCensusDiff,
  SourceUnreachableError,
} from "./lib/x402-list.mjs";
import { FETCH_OUTCOMES, fetchRecorded } from "./lib/fetch-recording.mjs";
import { writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name) => args.includes(name);

const date = flag("--date") ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error("capture-x402-list: --date must be YYYY-MM-DD");
  process.exit(2);
}
const dry = has("--dry");
const maxRequests = Number(flag("--max-requests") ?? "30");
const delayMs = Number(flag("--delay-ms") ?? "500");
const perPage = Number(flag("--per-page") ?? "100");
if (!Number.isInteger(maxRequests) || maxRequests < 2) {
  console.error("capture-x402-list: --max-requests must be an integer >= 2");
  process.exit(2);
}
if (!Number.isFinite(delayMs) || delayMs < 0) {
  console.error("capture-x402-list: --delay-ms must be a number >= 0");
  process.exit(2);
}
if (!Number.isInteger(perPage) || perPage < 1) {
  console.error("capture-x402-list: --per-page must be a positive integer");
  process.exit(2);
}

const DATA_DIR = join(ROOT, "data/x402-list");
const SNAPSHOT = resolve(flag("--snapshot-out") ?? join(DATA_DIR, `${date}.json.gz`));
const GENERATED = resolve(flag("--generated-out") ?? join(ROOT, "apps/console/src/lib/x402-list.generated.json"));
const SERIES = resolve(flag("--series-out") ?? join(ROOT, "apps/console/src/lib/x402-list.series.jsonl"));

const USER_AGENT = "paystage-x402-list/1.0 (+https://paystage.xyz)";

function fail(code, message) {
  console.error(`capture-x402-list: ${message}`);
  process.exit(code);
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `unreadable ${label} at ${path} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Default census input: the dated file for this capture, else the newest dated census we committed. */
function defaultCensusPath() {
  const exact = join(DATA_DIR, `census-hosts-${date}.json`);
  if (existsSync(exact)) return exact;
  const files = existsSync(DATA_DIR)
    ? readdirSync(DATA_DIR)
        .filter((name) => /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort()
    : [];
  return files.length ? join(DATA_DIR, files[files.length - 1]) : null;
}

const censusPathArg = flag("--census-hosts");
const censusPath = censusPathArg ? resolve(censusPathArg) : defaultCensusPath();
if (!censusPath || !existsSync(censusPath)) {
  fail(2, `no census host list at ${censusPath ?? join(DATA_DIR, `census-hosts-${date}.json`)} — pass --census-hosts <file>`);
}
const censusDoc = readJson(censusPath, "census host list");
let census;
try {
  census = censusFromInputs({ censusDoc, hostSource: relative(ROOT, censusPath) });
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}

/** One page request through the shared recorder; any failure names status, bytes and attempts. */
async function fetchJson(url, { page }) {
  const result = await fetchRecorded(url, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    timeoutMs: 30_000,
    attempts: 4,
    retryDelayMs: 1_000,
    parse: (text) => JSON.parse(text),
    isEmpty: (parsed) => parsed === null || typeof parsed !== "object",
  });
  if (result.outcome !== FETCH_OUTCOMES.OK) {
    throw new SourceUnreachableError({
      url,
      status: result.status,
      bytes: result.bytes,
      outcome: result.outcome,
      attempts: result.attempts,
      error: result.error ?? `page ${page}`,
    });
  }
  return result.parsed;
}

const budget = { used: 0, max: maxRequests };
const fetchedAt = new Date().toISOString();
let walk;
try {
  walk = await walkX402List({ fetchJson, budget, perPage, delayMs });
  console.error(
    `capture-x402-list: verified ${walk.rawRows.length.toLocaleString("en-US")} of ${walk.total.toLocaleString("en-US")} service row(s) in ${walk.pages.length} page(s) · ${budget.used}/${budget.max} request(s)`,
  );
} catch (error) {
  fail(1, error instanceof Error ? error.message : String(error));
}

let snapshot;
try {
  snapshot = buildX402ListSnapshot({ at: date, fetchedAt, walk, census });
} catch (error) {
  fail(1, error instanceof Error ? error.message : String(error));
}

/** Previous dated snapshot strictly older than this date, for the outside-census day diff. */
function previousSnapshot() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
    .map((name) => name.replace(/\.json\.gz$/, ""))
    .filter((day) => day < date)
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `${files[files.length - 1]}.json.gz`);
  try {
    return JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
  } catch (error) {
    fail(2, `unreadable previous snapshot ${path} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

const previous = previousSnapshot();
if (previous) snapshot = withOutsideCensusDiff(snapshot, previous);

/** Newest dated agreement audit input at or before this snapshot date, if one is committed. */
function loadAgreementInput() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^agreement-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^agreement-|\.json$/g, ""))
    .filter((day) => day <= date)
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `agreement-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list agreement input");
}
const agreementInput = loadAgreementInput();

/** Newest dated traction reconciliation input (carries its own read date beside the snapshot). */
function loadTractionInput() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^traction-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^traction-|\.json$/g, ""))
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `traction-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list traction input");
}
const tractionInput = loadTractionInput();

/** Newest dated settlement-share read (#1571): the two denominators side by side. */
function loadSettlementInput() {
  if (!existsSync(DATA_DIR)) return null;
  const files = readdirSync(DATA_DIR)
    .filter((name) => /^settlement-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace(/^settlement-|\.json$/g, ""))
    .sort();
  if (files.length === 0) return null;
  const path = join(DATA_DIR, `settlement-${files[files.length - 1]}.json`);
  return readJson(path, "x402-list settlement input");
}
const settlementInput = loadSettlementInput();

let summary;
try {
  summary = deriveSummaryFromSnapshot(snapshot, census, { agreement: agreementInput, traction: tractionInput, settlement: settlementInput });
} catch (error) {
  fail(1, error instanceof Error ? error.message : String(error));
}

if (dry) {
  console.error(
    `capture-x402-list: dry — ${date} — ${summary.counts.services.toLocaleString("en-US")} services / ${summary.counts.endpoints.toLocaleString("en-US")} endpoints / ${summary.counts.hosts.toLocaleString("en-US")} hosts; ` +
      `${summary.census.hostsOutsideCensus.toLocaleString("en-US")} outside the ${summary.census.hosts.toLocaleString("en-US")}-host census; ` +
      `status ${JSON.stringify(summary.counts.status)}; attribution "${summary.attribution}"; ${budget.used}/${budget.max} request(s)`,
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
  label: "x402-list",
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

console.log(
  `capture-x402-list: ${date} — ${summary.counts.services.toLocaleString("en-US")} services, ${summary.counts.endpoints.toLocaleString("en-US")} endpoints, ${summary.counts.hosts.toLocaleString("en-US")} hosts ` +
    `(${summary.census.hostsOutsideCensus.toLocaleString("en-US")} outside the ${summary.census.hosts.toLocaleString("en-US")}-host census: ${summary.census.hostsInCensus.toLocaleString("en-US")} in); ` +
    `status ${JSON.stringify(summary.counts.status)} (x402-list.com's own status, not liveness); ` +
    `${budget.used}/${budget.max} request(s); attribution "${summary.attribution}"`,
);

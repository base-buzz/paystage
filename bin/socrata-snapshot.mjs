#!/usr/bin/env node
/**
 * #687 — capture the Socrata tier, one dated snapshot per dataset.
 *
 * The network is here and nowhere else. Tests and the guard read committed files; a request path
 * never imports this script and no package depends on it.
 *
 *   node bin/socrata-snapshot.mjs --capture [--dataset <slug>] [--date YYYY-MM-DD]
 *   node bin/socrata-snapshot.mjs --check
 *   node bin/socrata-snapshot.mjs --project
 *   node bin/socrata-snapshot.mjs --diff [--dataset <slug>]
 *   node bin/socrata-snapshot.mjs --resolve --dataset <slug> --key <value> [--date YYYY-MM-DD]
 *
 * One bounded request per dataset for the rows, plus the portal's own metadata and count. No key,
 * no login, no paid API, identifying user agent, 60 s timeout. A refusal is recorded in the
 * manifest's `refused` list and the run moves on — it is never retried behind a block.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DATASETS,
  MANIFEST_PATH,
  PROJECTION_PATH,
  SNAPSHOT_ROW_CAP,
  buildManifest,
  canonicalize,
  canonicalJson,
  countApiUrl,
  diffPath,
  diffSnapshots,
  hashRows,
  historyWindow,
  metadataApiUrl,
  normalizeLicence,
  projectManifest,
  resolveRecord,
  rowsApiUrl,
  snapshotIdFor,
  snapshotPath,
  utcDate,
  validateManifest,
  verifySnapshot,
} from "../scripts/lib/socrata-snapshots.mjs";
import {
  RECORDS_PATH,
  SnapshotExistsError,
  buildServedTable,
  rebuildProblems,
  renderDiffFile,
  renderProjection,
  renderServedTable,
  writeImmutableSnapshot,
} from "../scripts/lib/etl-contract.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = join(ROOT, MANIFEST_PATH);
const PROJECTION = join(ROOT, PROJECTION_PATH);
const RECORDS = join(ROOT, RECORDS_PATH);
const PAGE = join(ROOT, "apps/console/src/app/history/page.tsx");
const USER_AGENT = "paystage-socrata-snapshot/1.0 (+https://paystage.xyz/history)";
const TIMEOUT_MS = 60_000;

function parseArgs(argv) {
  const args = { mode: "capture", dataset: null, date: null, key: null, cap: SNAPSHOT_ROW_CAP };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (
      arg === "--capture" ||
      arg === "--check" ||
      arg === "--project" ||
      arg === "--records" ||
      arg === "--rebuild" ||
      arg === "--diff" ||
      arg === "--resolve"
    ) {
      args.mode = arg.slice(2);
    } else if (arg === "--dataset") args.dataset = argv[++index];
    else if (arg === "--date") args.date = utcDate(argv[++index]);
    else if (arg === "--key") args.key = argv[++index];
    else if (arg === "--cap") args.cap = Number(argv[++index]);
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(args.cap) || args.cap < 1 || args.cap > 1000) throw new Error("--cap must be an integer between 1 and 1000");
  return args;
}

function fail(message, code = 1) {
  console.error(`socrata-snapshot: ${message}`);
  process.exit(code);
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`, 2);
  }
}

function writeJson(path, value, { pretty = false } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)}\n`);
}

/** Write pre-rendered bytes. The render functions are shared with the guard, so bytes cannot drift. */
function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Rebuild the served record table from the committed snapshots. Derived, so it is replaceable. */
function writeServedRecords(manifest) {
  const docs = loadSnapshotDocs(manifest);
  const table = buildServedTable(manifest, docs);
  writeText(RECORDS, renderServedTable(table));
  return table;
}

async function fetchJson(url, label) {
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${label}: HTTP ${response.status} — ${text.slice(0, 160).replace(/\s+/g, " ")}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: response is not JSON — ${text.slice(0, 120).replace(/\s+/g, " ")}`);
  }
}

function loadManifest() {
  if (!existsSync(MANIFEST)) {
    return buildManifest({ datasets: [] });
  }
  return readJson(MANIFEST, MANIFEST_PATH);
}

function manifestDatasets(manifest) {
  const bySlug = new Map((manifest.datasets ?? []).map((dataset) => [dataset.slug, dataset]));
  return DATASETS.map((base) => {
    const existing = bySlug.get(base.slug);
    return (
      existing ?? {
        ...base,
        licence: null,
        sourceRowCount: 0,
        sourceRowCountAt: null,
        rowsUpdatedAt: null,
        apiUrl: rowsApiUrl(base),
        cap: SNAPSHOT_ROW_CAP,
        snapshots: [],
      }
    );
  });
}

function loadSnapshotDocs(manifest) {
  const files = new Map();
  for (const dataset of manifest.datasets ?? []) {
    for (const snapshot of dataset.snapshots ?? []) {
      const path = join(ROOT, snapshot.file);
      if (existsSync(path)) files.set(snapshot.snapshotId, readJson(path, snapshot.file));
      if (snapshot.diff?.file) {
        const diffFile = join(ROOT, snapshot.diff.file);
        if (existsSync(diffFile)) files.set(`diff:${snapshot.snapshotId}`, readJson(diffFile, snapshot.diff.file));
      }
    }
  }
  return files;
}

function printCaptured(result) {
  const dataset = result.dataset;
  const latest = dataset.snapshots.at(-1);
  const diff = latest.diff;
  console.log(
    `${dataset.slug}: ${latest.capturedRows} of ${latest.sourceRowCount} rows · ${latest.contentHash.slice(0, 20)}… · ${snapshotIdFor(dataset.slug, latest.date)}`,
  );
  console.log(
    diff.status === "baseline"
      ? "  diff: baseline, empty — a second capture is required before a diff means anything"
      : `  diff: +${diff.added} added, -${diff.removed} removed from the window, ${diff.changed} changed`,
  );
}

async function capture(args) {
  const date = args.date ?? utcDate();
  const manifest = loadManifest();
  const datasets = manifestDatasets(manifest);
  const selected = args.dataset ? datasets.filter((dataset) => dataset.slug === args.dataset) : datasets;
  if (!selected.length) fail(`no such dataset: ${args.dataset}`, 2);
  const refused = (manifest.refused ?? []).filter(
    (entry) => !selected.some((dataset) => dataset.slug === entry.slug),
  );

  let failures = 0;
  const captured = [];
  for (const dataset of selected) {
    const base = { slug: dataset.slug, domain: dataset.domain, resourceId: dataset.resourceId };
    try {
      const metadata = await fetchJson(metadataApiUrl(dataset), `${dataset.slug} metadata`);
      /* #1265: refuse before fetching rows or writing a snapshot when the licence id is not admitted. */
      const licence = normalizeLicence(metadata);
      if (!licence.admitted) {
        const error = new Error(
          `${licence.report}: ${licence.reason}${licence.licenseId ? ` (licenseId ${licence.licenseId})` : ""}`,
        );
        error.report = licence.report;
        error.licenceId = licence.licenseId;
        error.licenceReason = licence.reason;
        throw error;
      }
      const counts = await fetchJson(countApiUrl(dataset), `${dataset.slug} count`);
      const countRow = Array.isArray(counts) ? counts[0] : counts;
      const sourceRowCount = Number(countRow?.n);
      const uniqueKeys = Number(countRow?.u);
      if (!Number.isInteger(sourceRowCount) || sourceRowCount < 0) throw new Error(`count endpoint returned no usable n: ${JSON.stringify(counts).slice(0, 120)}`);
      if (uniqueKeys !== sourceRowCount) {
        throw new Error(`key ${dataset.keyField} is not unique (${uniqueKeys} distinct of ${sourceRowCount}); refusing to diff on it`);
      }
      const rows = await fetchJson(rowsApiUrl(dataset, args.cap), `${dataset.slug} rows`);
      if (!Array.isArray(rows)) throw new Error("the rows endpoint returned something other than an array");
      if (!rows.length) throw new Error("the rows endpoint returned no rows");
      if (rows.length > args.cap) throw new Error(`the rows endpoint returned ${rows.length} rows for a cap of ${args.cap}`);
      for (const row of rows) {
        if (row?.[dataset.keyField] === undefined || row?.[dataset.keyField] === null || row?.[dataset.keyField] === "") {
          throw new Error(`a captured row has no ${dataset.keyField}`);
        }
      }
      const canonicalRows = rows.map(canonicalize);
      const contentHash = hashRows(canonicalRows);
      const capturedAt = new Date().toISOString();
      const snapshotId = snapshotIdFor(dataset.slug, date);
      const previous = [...dataset.snapshots].filter((snapshot) => snapshot.date < date).sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;

      if (dataset.snapshots.some((snapshot) => snapshot.date === date)) {
        const same = dataset.snapshots.find((snapshot) => snapshot.date === date);
        if (same.contentHash === contentHash) {
          console.log(`${dataset.slug}: already captured ${date} with the same hash — unchanged`);
          captured.push(dataset);
          continue;
        }
        throw new Error(`a snapshot for ${date} already exists with a different hash; refusing to overwrite history`);
      }

      const doc = {
        schemaVersion: 1,
        snapshotId,
        dataset: dataset.slug,
        domain: dataset.domain,
        resourceId: dataset.resourceId,
        keyField: dataset.keyField,
        capturedAt,
        sourceRowCount,
        capturedRows: canonicalRows.length,
        cap: args.cap,
        apiUrl: rowsApiUrl(dataset, args.cap),
        contentHash,
        rows: canonicalRows,
      };
      const file = snapshotPath(dataset.slug, date);
      /**
       * #669 — **the immutability rule.** The manifest check above catches a re-capture on the same
       * date; the exclusive create catches the case the manifest cannot: a file that already exists
       * on disk but is not in the manifest (an interrupted run, a hand-copied snapshot, a second
       * writer). The path wins, and the existing bytes are left alone.
       */
      try {
        writeImmutableSnapshot(join(ROOT, file), doc);
      } catch (error) {
        if (error instanceof SnapshotExistsError) {
          throw new Error(`a snapshot file already exists at ${file}; refusing to overwrite history even though the manifest does not list it`);
        }
        throw error;
      }

      let diff;
      if (!previous) {
        diff = { status: "baseline", base: null, file: null, added: 0, removed: 0, changed: 0 };
      } else {
        const previousPath = join(ROOT, previous.file);
        const before = readJson(previousPath, previous.file);
        const computed = diffSnapshots(before, doc);
        const computedPath = diffPath(dataset.slug, date);
        writeText(join(ROOT, computedPath), renderDiffFile(dataset.slug, computed));
        diff = {
          status: "computed",
          base: previous.snapshotId,
          file: computedPath,
          added: computed.counts.added,
          removed: computed.counts.removed,
          changed: computed.counts.changed,
        };
      }

      dataset.name = DATASETS.find((entry) => entry.slug === dataset.slug)?.name ?? dataset.name;
      dataset.licence = licence;
      dataset.sourceRowCount = sourceRowCount;
      dataset.sourceRowCountAt = capturedAt;
      dataset.rowsUpdatedAt = Number.isFinite(Number(metadata?.rowsUpdatedAt))
        ? new Date(Number(metadata.rowsUpdatedAt) * 1000).toISOString()
        : null;
      dataset.apiUrl = rowsApiUrl(dataset, args.cap);
      dataset.cap = args.cap;
      dataset.lastError = null;
      dataset.snapshots = [...dataset.snapshots, {
        snapshotId,
        date,
        capturedAt,
        file,
        contentHash,
        capturedRows: canonicalRows.length,
        sourceRowCount,
        rowsUpdatedAt: dataset.rowsUpdatedAt,
        diff,
      }];
      captured.push(dataset);
      printCaptured({ dataset });
    } catch (error) {
      failures += 1;
      const reason = error instanceof Error ? error.message : String(error);
      const licenceRefusal = typeof error?.report === "string" ? error : null;
      if (licenceRefusal) {
        /* A dataset whose licence is not admitted is not part of the corpus, even if an older capture exists. */
        dataset.licence = {
          ...(dataset.licence ?? {}),
          licenseId: licenceRefusal.licenceId ?? null,
          admitted: false,
          report: licenceRefusal.report,
          reason: licenceRefusal.licenceReason ?? reason,
          note: licenceRefusal.licenceReason ?? reason,
        };
      }
      dataset.lastError = { at: new Date().toISOString(), reason };
      refused.push({
        ...base,
        at: new Date().toISOString(),
        reason,
        keyField: dataset.keyField,
        ...(licenceRefusal ? { report: licenceRefusal.report, licenceId: licenceRefusal.licenceId ?? null } : {}),
      });
      console.error(`${dataset.slug}: refused — ${reason}`);
    }
  }

  const compact = datasets
    .filter((dataset) => dataset.snapshots.length > 0 && dataset.licence?.admitted !== false)
    .map((dataset) => {
      const { lastError, ...rest } = dataset;
      return rest;
    });
  const manifestOut = buildManifest({
    datasets: compact.sort((a, b) => DATASETS.findIndex((entry) => entry.slug === a.slug) - DATASETS.findIndex((entry) => entry.slug === b.slug)),
    refused,
    cap: args.cap,
  });
  writeJson(MANIFEST, manifestOut, { pretty: true });
  writeText(PROJECTION, renderProjection(manifestOut));
  const records = writeServedRecords(manifestOut);
  const window = historyWindow(manifestOut);
  console.log(`manifest: ${manifestOut.datasets.length} datasets, ${window.captures} capture date(s), window ${window.label}`);
  console.log(`records: ${records.records.length} served records, each carrying its snapshot_id`);
  if (failures) console.error(`socrata-snapshot: ${failures} dataset(s) refused; the rest are captured and the refusals are in the manifest`);
  process.exit(failures ? 1 : 0);
}

/** The rebuild check over committed bytes: snapshots in, derived artefacts out, twice. */
function rebuildCheck() {
  if (!existsSync(MANIFEST)) fail(`manifest is missing at ${MANIFEST_PATH}`, 2);
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  const docs = loadSnapshotDocs(manifest);
  const diffBytes = new Map();
  for (const dataset of manifest.datasets ?? []) {
    for (const snapshot of dataset.snapshots ?? []) {
      if (!snapshot.diff?.file) continue;
      const path = join(ROOT, snapshot.diff.file);
      if (existsSync(path)) diffBytes.set(snapshot.snapshotId, readFileSync(path, "utf8"));
    }
  }
  const recordsBytes = existsSync(RECORDS) ? readFileSync(RECORDS, "utf8") : null;
  const projectionBytes = existsSync(PROJECTION) ? readFileSync(PROJECTION, "utf8") : null;
  return rebuildProblems({ manifest, docs, recordsBytes, projectionBytes, diffBytes });
}

function check() {
  if (!existsSync(MANIFEST)) fail(`manifest is missing at ${MANIFEST_PATH}`, 2);
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  const files = loadSnapshotDocs(manifest);
  const projection = existsSync(PROJECTION) ? readJson(PROJECTION, PROJECTION_PATH) : null;
  const problems = validateManifest(manifest, { files, projection });
  if (!existsSync(PAGE)) problems.push("apps/console/src/app/history/page.tsx is missing");
  else {
    const source = readFileSync(PAGE, "utf8");
    if (!source.includes("socrata-history.generated.json")) problems.push("the page does not read the generated projection");
    if (!source.includes("copy.disclaimer")) problems.push("the page does not render the disclaimer from the projection");
  }
  problems.push(...rebuildCheck());
  if (problems.length) {
    console.error(`check-socrata-snapshots: ${problems.length} problem(s)`);
    for (const problem of problems.slice(0, 25)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const window = historyWindow(manifest);
  console.log(
    `check-socrata-snapshots: ${manifest.datasets.length} datasets, ${manifest.datasets.reduce((sum, dataset) => sum + dataset.snapshots.length, 0)} snapshot(s), window ${window.label}, valid`,
  );
}

function project() {
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  writeText(PROJECTION, renderProjection(manifest));
  const records = writeServedRecords(manifest);
  console.log(`socrata-snapshot: wrote ${PROJECTION_PATH} and ${RECORDS_PATH} (${records.records.length} records)`);
}

function records() {
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  const table = writeServedRecords(manifest);
  console.log(`socrata-snapshot: wrote ${RECORDS_PATH} — ${table.records.length} records, every one with a snapshot_id`);
}

function rebuild() {
  const problems = rebuildCheck();
  if (problems.length) {
    console.error(`socrata-snapshot: rebuild failed — ${problems.length} problem(s)`);
    for (const problem of problems.slice(0, 25)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log("socrata-snapshot: rebuild is byte-identical twice — records, projection and diffs re-derive from the raw snapshots");
}

function diff(args) {
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  const datasets = args.dataset ? manifest.datasets.filter((dataset) => dataset.slug === args.dataset) : manifest.datasets;
  if (!datasets.length) fail(`no such dataset: ${args.dataset}`, 2);
  for (const dataset of datasets) {
    const snapshots = [...dataset.snapshots].sort((a, b) => (a.date < b.date ? 1 : -1));
    if (snapshots.length < 2) {
      console.log(`${dataset.slug}: baseline only (${snapshots[0]?.date}); the diff is empty until a second capture exists`);
      continue;
    }
    const latest = snapshots[0];
    const file = latest.diff?.file ? join(ROOT, latest.diff.file) : null;
    if (file && existsSync(file)) {
      const diffDoc = readJson(file, latest.diff.file);
      console.log(`${dataset.slug}: ${diffDoc.from} → ${diffDoc.to}`);
      console.log(`  added ${diffDoc.counts.added}, removed from window ${diffDoc.counts.removed}, changed ${diffDoc.counts.changed}`);
      for (const entry of diffDoc.added.slice(0, 5)) console.log(`  + ${entry.key}`);
      for (const entry of diffDoc.removed.slice(0, 5)) console.log(`  - ${entry.key}`);
      for (const entry of diffDoc.changed.slice(0, 5)) console.log(`  ~ ${entry.key} (${entry.fields.map((field) => field.field).join(", ")})`);
    } else {
      console.log(`${dataset.slug}: diff file is missing`);
    }
  }
}

function resolveOne(args) {
  if (!args.dataset || args.key === null) fail("--resolve needs --dataset and --key", 2);
  const manifest = readJson(MANIFEST, MANIFEST_PATH);
  const files = loadSnapshotDocs(manifest);
  const docs = [...files.entries()].filter(([key]) => !key.startsWith("diff:")).map(([, doc]) => doc);
  const result = resolveRecord(manifest, docs, { dataset: args.dataset, key: args.key, date: args.date ?? utcDate(), searchEarlier: true });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.found ? 0 : 1);
}

function help() {
  console.log(`usage:
  node bin/socrata-snapshot.mjs --capture [--dataset <slug>] [--date YYYY-MM-DD] [--cap N]
  node bin/socrata-snapshot.mjs --check
  node bin/socrata-snapshot.mjs --project
  node bin/socrata-snapshot.mjs --diff [--dataset <slug>]
  node bin/socrata-snapshot.mjs --records
  node bin/socrata-snapshot.mjs --rebuild
  node bin/socrata-snapshot.mjs --resolve --dataset <slug> --key <value> [--date YYYY-MM-DD]`);
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) help();
  else if (args.mode === "capture") await capture(args);
  else if (args.mode === "check") check();
  else if (args.mode === "project") project();
  else if (args.mode === "records") records();
  else if (args.mode === "rebuild") rebuild();
  else if (args.mode === "diff") diff(args);
  else if (args.mode === "resolve") resolveOne(args);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

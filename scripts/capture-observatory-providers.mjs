#!/usr/bin/env node
/**
 * Copy the observatory's per-provider capture into the repo, so income validity is re-derivable offline (#810).
 *
 * The committed `market-observatory.source.json` carries the *aggregate* line only: providers, transfers and the
 * two income totals. That is enough to re-derive the recorded figures, and not enough to ask which host's income
 * those figures came from — so the validity rule (`scripts/lib/income-validity.mjs`) had no committed per-host
 * input. This script writes one.
 *
 * It reads a snapshot the capture already stored (never the network), keeps the four fields the rule needs
 * (`host`, `income7dUsd`, `transfers7d`, `payers7d`), and records the snapshot's file, sha256 and row count so the
 * copied rows are provably the capture's own. The generated file is committed; CI reads it and never needs
 * `/work/ops`.
 *
 *   node scripts/capture-observatory-providers.mjs /work/ops/docs/state/market-snapshots/2026-12-06-453d19154d458600.json.gz
 *   node scripts/capture-observatory-providers.mjs --check
 *
 * Exit 0 written/in step · 1 the snapshot is unreadable or the committed copy drifted.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/market-observatory.providers.json");
export const SCHEMA = "paystage-observatory-providers/v1";

const num = (value) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** The snapshot filename is `<at>-<sha8>.json.gz`; both facts are provenance, so both are asserted. */
function factsFromPath(path) {
  const match = /(\d{4}-\d{2}-\d{2})-([0-9a-f]{8,64})\.json(?:\.gz)?$/.exec(path);
  if (!match) throw new Error(`capture-observatory-providers: cannot read the date and digest from ${path}`);
  return { at: match[1], sha8: match[2] };
}

function readSnapshot(path) {
  const buffer = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error(`capture-observatory-providers: ${path} is not an array of provider rows`);
  /** The capture's own `<date>-<digest>` name is the sha256 of the **decompressed** rows, not of the gzip container. */
  return { rows, sha256: createHash("sha256").update(text).digest("hex"), fileSha256: createHash("sha256").update(buffer).digest("hex") };
}

function build(path) {
  const { at, sha8 } = factsFromPath(path);
  const { rows, sha256, fileSha256 } = readSnapshot(path);
  if (!sha256.startsWith(sha8)) {
    throw new Error(`capture-observatory-providers: ${path} hashes to ${sha256}, which does not start with its name's ${sha8}`);
  }
  const hosts = new Set();
  const compact = rows.map((row, index) => {
    const host = typeof row?.host === "string" ? row.host.trim().toLowerCase() : "";
    if (host === "") throw new Error(`capture-observatory-providers: row ${index} has no host`);
    if (hosts.has(host)) throw new Error(`capture-observatory-providers: ${host} appears twice`);
    hosts.add(host);
    return {
      host,
      income7dUsd: num(row?.income7dUsd),
      transfers7d: Math.round(num(row?.transfers7d)),
      payers7d: Math.round(num(row?.payers7d)),
    };
  });
  return {
    schema: SCHEMA,
    at,
    source: "https://logicnodes.io/v1/observatory/providers",
    snapshot: `docs/state/market-snapshots/${path.split("/").pop()}`,
    sha256,
    fileSha256,
    sourceTotal: rows.length,
    fetched: compact.length,
    complete: true,
    rows: compact,
  };
}

/** A committed copy is a capture only if its own proof fields close; this needs no ops volume. */
export function problems(record) {
  const out = [];
  if (record?.schema !== SCHEMA) out.push(`schema is ${String(record?.schema)}, expected ${SCHEMA}`);
  if (!Number.isInteger(record?.sourceTotal) || !Number.isInteger(record?.fetched)) out.push("sourceTotal/fetched are not integers");
  if (record?.sourceTotal !== record?.fetched) out.push(`fetched ${record?.fetched} != sourceTotal ${record?.sourceTotal}`);
  if (record?.complete !== true) out.push("complete is not true");
  if (typeof record?.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(record.sha256)) out.push("sha256 is not a 64-hex digest");
  if (!Array.isArray(record?.rows) || record.rows.length !== record?.fetched) out.push("rows do not match fetched");
  let sum = 0;
  for (const row of record?.rows ?? []) {
    if (typeof row?.host !== "string" || row.host === "") out.push("a row has no host");
    if (!Number.isFinite(row?.income7dUsd) || row.income7dUsd < 0) out.push(`a row has no finite income7dUsd (${String(row?.host)})`);
    if (!Number.isInteger(row?.transfers7d) || row.transfers7d < 0) out.push(`a row has no integer transfers7d (${String(row?.host)})`);
    sum += num(row?.income7dUsd);
  }
  if (!(sum > 0)) out.push("the capture has no income");
  return out;
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("capture-observatory-providers: the committed copy is missing");
      process.exit(1);
    }
    const record = JSON.parse(readFileSync(OUT, "utf8"));
    const found = problems(record);
    if (found.length > 0) {
      for (const problem of found) console.error(`  FAIL ${problem}`);
      process.exit(1);
    }
    console.log(`capture-observatory-providers: ok — ${record.fetched.toLocaleString("en-US")} providers, ${record.at}, ${record.sha256.slice(0, 8)}`);
    process.exit(0);
  }
  const input = process.argv.slice(2).find((value) => !value.startsWith("-"));
  if (!input) {
    console.error("capture-observatory-providers: pass the snapshot path (or --check)");
    process.exit(1);
  }
  const record = build(resolve(input));
  const found = problems(record);
  if (found.length > 0) {
    for (const problem of found) console.error(`  FAIL ${problem}`);
    process.exit(1);
  }
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`capture-observatory-providers: wrote ${record.fetched.toLocaleString("en-US")} rows for ${record.at} (${record.sha256.slice(0, 8)}) → apps/console/src/lib/market-observatory.providers.json`);
}

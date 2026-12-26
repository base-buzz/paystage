#!/usr/bin/env node
/**
 * Capture the per-host inflow rows the price-band test needs (#1792).
 *
 * The observatory publishes one 7-day USDC inflow per payee and, for each host, the cheapest call it
 * advertises. Comparing the two is how a reader tells an x402-scale transfer from a general USDC
 * inflow: `income / transfers` far above the advertised price cannot be an x402 settlement. The
 * committed `market-observatory.providers.json` is the 2026-12-06 capture with no advertised price,
 * so this script copies the fields from a snapshot the capture already stored (never the network):
 * `host`, `income7dUsd`, `transfers7d`, `payers7d`, `cheapestUsd`.
 *
 * The rows are filtered to the ones that can carry a ratio (a transfer and a positive income) and
 * the source snapshot's own file name, row count and decompressed sha256 are recorded, so the copy
 * is provably the capture's own.
 *
 *   node scripts/gen-market-inflow-band.mjs /work/ops/docs/state/market-snapshots/2026-12-20-3133a18b48c1f914.json.gz
 *   node scripts/gen-market-inflow-band.mjs --check
 *
 * Exit 0 written/in step · 1 the snapshot is unreadable or the committed copy drifted · 2 usage.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/market-inflow-band.generated.json");
export const SCHEMA = "paystage-market-inflow-band/v1";

const num = (value) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** The snapshot filename is `<at>-<sha8>.json.gz`; both facts are provenance, so both are asserted. */
function factsFromPath(path) {
  const match = /(\d{4}-\d{2}-\d{2})-([0-9a-f]{8,64})\.json(?:\.gz)?$/.exec(path);
  if (!match) throw new Error(`gen-market-inflow-band: cannot read the date and digest from ${path}`);
  return { at: match[1], sha8: match[2] };
}

export function build(path) {
  const { at, sha8 } = factsFromPath(path);
  const buffer = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  const sha256 = createHash("sha256").update(text).digest("hex");
  if (!sha256.startsWith(sha8)) {
    throw new Error(`gen-market-inflow-band: ${path} hashes to ${sha256}, which does not start with its name's ${sha8}`);
  }
  const snapshot = JSON.parse(text);
  if (!Array.isArray(snapshot)) throw new Error("gen-market-inflow-band: the snapshot is not an array of provider rows");
  const hosts = new Set();
  const rows = [];
  for (const row of snapshot) {
    const host = typeof row?.host === "string" ? row.host.trim().toLowerCase() : "";
    const income7dUsd = num(row?.income7dUsd);
    const transfers7d = Math.round(num(row?.transfers7d));
    if (host === "" || transfers7d <= 0 || income7dUsd <= 0) continue;
    if (hosts.has(host)) throw new Error(`gen-market-inflow-band: ${host} appears twice`);
    hosts.add(host);
    const cheapest = row?.cheapestUsd === null || row?.cheapestUsd === undefined ? null : num(row.cheapestUsd);
    rows.push({
      host,
      income7dUsd,
      transfers7d,
      payers7d: Math.round(num(row?.payers7d)),
      cheapestUsd: cheapest !== null && cheapest > 0 ? cheapest : null,
    });
  }
  if (rows.length === 0) throw new Error("gen-market-inflow-band: no row carries a transfer and an income");
  // One value per payee is repeated on every host that shares it; keep the order deterministic.
  rows.sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host));
  return {
    schema: SCHEMA,
    at,
    source: "https://logicnodes.io/v1/observatory/providers",
    snapshot: `docs/state/market-snapshots/${path.split("/").pop()}`,
    sha256,
    rowsInSource: snapshot.length,
    rows: rows.length,
    providers: rows,
  };
}

/** A committed copy is a capture only if its own proof fields close; this needs no ops volume. */
export function problems(record) {
  const out = [];
  if (record?.schema !== SCHEMA) out.push(`schema is ${String(record?.schema)}, expected ${SCHEMA}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(record?.at))) out.push("at is not a date");
  if (typeof record?.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(record.sha256)) out.push("sha256 is not a 64-hex digest");
  if (!Array.isArray(record?.providers) || record.providers.length !== record?.rows) out.push("providers do not match rows");
  const hosts = new Set();
  for (const row of record?.providers ?? []) {
    if (typeof row?.host !== "string" || row.host === "") out.push("a row has no host");
    if (hosts.has(row?.host)) out.push(`${row.host} appears twice`);
    hosts.add(row?.host);
    if (!Number.isFinite(row?.income7dUsd) || row.income7dUsd <= 0) out.push(`a row has no positive income (${String(row?.host)})`);
    if (!Number.isInteger(row?.transfers7d) || row.transfers7d <= 0) out.push(`a row has no integer transfers (${String(row?.host)})`);
    if (row?.cheapestUsd !== null && !(Number.isFinite(row?.cheapestUsd) && row.cheapestUsd > 0)) {
      out.push(`a row has a price that is neither null nor positive (${String(row?.host)})`);
    }
  }
  return out;
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("gen-market-inflow-band: the committed copy is missing");
      process.exit(1);
    }
    const record = JSON.parse(readFileSync(OUT, "utf8"));
    const found = problems(record);
    if (found.length > 0) {
      for (const problem of found) console.error(`  FAIL ${problem}`);
      process.exit(1);
    }
    console.log(`gen-market-inflow-band: ok — ${record.rows.toLocaleString("en-US")} rows, ${record.at}, ${record.sha256.slice(0, 8)}`);
    process.exit(0);
  }
  const input = process.argv.slice(2).find((value) => !value.startsWith("-"));
  if (!input) {
    console.error("gen-market-inflow-band: pass the snapshot path, or --check");
    process.exit(2);
  }
  try {
    const record = build(resolve(input));
    writeFileSync(OUT, `${JSON.stringify(record)}\n`);
    console.log(`gen-market-inflow-band: wrote ${record.rows.toLocaleString("en-US")} rows from ${record.snapshot} (${record.sha256.slice(0, 8)})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

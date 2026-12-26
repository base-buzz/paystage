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
 * is provably the capture's own. Each row also joins the same-date host sweep for its payee set
 * (#1788 / R725): `api.cleave.fi` carries $562.7M on the zero address and must be identifiable as
 * non-receivable from the committed copy, not only from a host blocklist that can go stale.
 *
 *   node scripts/gen-market-inflow-band.mjs \
 *     --sweep /work/ops/docs/state/host-sweep-2026-12-20.json \
 *     /work/ops/docs/state/market-snapshots/2026-12-20-3133a18b48c1f914.json.gz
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

/** The host sweep's filename is `<name>-<date>.json`; the date is the only provenance in the name. */
function sweepDateFromPath(path) {
  const match = /(\d{4}-\d{2}-\d{2})\.json(?:\.gz)?$/.exec(path);
  if (!match) throw new Error(`gen-market-inflow-band: cannot read the date from ${path}`);
  return match[1];
}

/** Every address a sweep row advertises, normalised; empty strings dropped. */
function sweepPayees(row) {
  const values = [row?.payTo, ...(Array.isArray(row?.accepts) ? row.accepts.map((accept) => accept?.payTo) : [])];
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim() !== "").map((value) => value.trim().toLowerCase()))].sort();
}

export function build(path, sweepPath) {
  if (!sweepPath) throw new Error("gen-market-inflow-band: pass --sweep <host-sweep.json> so every row carries its payee set");
  const sweepAt = sweepDateFromPath(sweepPath);
  const sweepBuffer = readFileSync(sweepPath);
  const sweepText = sweepPath.endsWith(".gz") ? gunzipSync(sweepBuffer).toString("utf8") : sweepBuffer.toString("utf8");
  const sweep = JSON.parse(sweepText);
  if (!Array.isArray(sweep?.rows)) throw new Error("gen-market-inflow-band: the sweep is not an array of host rows");
  if (sweep.at && !String(sweep.at).startsWith(sweepAt)) {
    throw new Error(`gen-market-inflow-band: the sweep's own date ${sweep.at} is not the date in its filename`);
  }
  const sweepByHost = new Map();
  for (const row of sweep.rows) {
    const host = typeof row?.host === "string" ? row.host.trim().toLowerCase() : "";
    if (host !== "") sweepByHost.set(host, row);
  }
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
    const sweepRow = sweepByHost.get(host);
    if (!sweepRow) throw new Error(`gen-market-inflow-band: ${host} is in the volume capture but has no row in ${sweepPath}`);
    const payees = sweepPayees(sweepRow);
    const payee = typeof sweepRow.payTo === "string" && sweepRow.payTo.trim() !== "" ? sweepRow.payTo.trim().toLowerCase() : null;
    rows.push({
      host,
      income7dUsd,
      transfers7d,
      payers7d: Math.round(num(row?.payers7d)),
      cheapestUsd: cheapest !== null && cheapest > 0 ? cheapest : null,
      payee,
      payees,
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
    sweep: {
      path: `docs/state/${sweepPath.split("/").pop()}`,
      at: sweepAt,
      rows: sweep.rows.length,
      sha256: createHash("sha256").update(sweepText).digest("hex"),
    },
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
  const sweep = record?.sweep;
  if (!/^docs\/state\/host-sweep-\d{4}-\d{2}-\d{2}\.json$/.test(String(sweep?.path))) out.push("sweep.path is not a dated host-sweep path");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(sweep?.at))) out.push("sweep.at is not a date");
  if (!Number.isInteger(sweep?.rows) || sweep.rows <= 0) out.push("sweep.rows is not a positive integer");
  if (!/^[0-9a-f]{64}$/.test(String(sweep?.sha256))) out.push("sweep.sha256 is not a 64-hex digest");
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
    if (row?.payee !== null && (typeof row?.payee !== "string" || row.payee === "")) {
      out.push(`a row has a payee that is neither null nor an address (${String(row?.host)})`);
    }
    if (!Array.isArray(row?.payees) || row.payees.some((value) => typeof value !== "string" || value === "")) {
      out.push(`a row has no clean payee set (${String(row?.host)})`);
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
  const flag = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  const sweepPath = flag("--sweep");
  const input = process.argv.slice(2).find((value) => !value.startsWith("-") && value !== sweepPath);
  if (!input || !sweepPath) {
    console.error("gen-market-inflow-band: pass --sweep <host-sweep.json> and the snapshot path, or --check");
    process.exit(2);
  }
  try {
    const record = build(resolve(input), resolve(sweepPath));
    writeFileSync(OUT, `${JSON.stringify(record)}\n`);
    console.log(`gen-market-inflow-band: wrote ${record.rows.toLocaleString("en-US")} rows from ${record.snapshot} (${record.sha256.slice(0, 8)})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

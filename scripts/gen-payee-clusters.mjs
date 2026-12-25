#!/usr/bin/env node
/**
 * Generate the payee-cluster income artefact (#1789).
 *
 * The payee identity comes from the dated host sweep (one challenge per host, with its primary
 * `payTo` and every advertised `accepts[].payTo`); the income comes from the observatory volume
 * capture of the same date, joined on host. Both are committed/dated inputs in the ops tree, and
 * this script copies nothing else: it records each input's path, date and sha256 so the committed
 * rows are provably that capture's.
 *
 *   node scripts/gen-payee-clusters.mjs \
 *     --sweep /work/ops/docs/state/host-sweep-2026-12-20.json \
 *     --volume /work/ops/docs/state/market-snapshots/2026-12-20-3133a18b48c1f914.json.gz
 *   node scripts/gen-payee-clusters.mjs --check   # validate the committed artefact offline
 *
 * Exit 0 written/in step · 1 the inputs are unreadable or the committed copy drifted · 2 usage.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { assertPayeeClusters, derivePayeeClusters } from "./lib/payee-clusters.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/payee-clusters.generated.json");

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

/**
 * The date a dated input's filename carries. The observatory snapshot is `<date>-<sha8>.json.gz`
 * and its digest is asserted against the bytes; the host sweep is `<name>-<date>.json` and only
 * the date is in the name, so the digest is recorded from the bytes instead of checked.
 */
export function factsFromPath(path) {
  const match = /(\d{4}-\d{2}-\d{2})-([0-9a-f]{8,64})\.json(?:\.gz)?$/.exec(path);
  if (match) return { at: match[1], sha8: match[2] };
  const dated = /(\d{4}-\d{2}-\d{2})\.json(?:\.gz)?$/.exec(path);
  if (!dated) throw new Error(`gen-payee-clusters: cannot read the date from ${path}`);
  return { at: dated[1], sha8: null };
}

/** The digest is of the decompressed text, which is what the snapshot filename carries. */
function readJson(path) {
  const buffer = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  return { json: JSON.parse(text), sha256: sha256(text), bytes: buffer.length };
}

export function build({ sweepPath, volumePath }) {
  const sweep = readJson(sweepPath);
  const volume = readJson(volumePath);
  if (!Array.isArray(sweep.json?.rows)) throw new Error("gen-payee-clusters: the sweep has no rows");
  if (!Array.isArray(volume.json)) throw new Error("gen-payee-clusters: the volume capture is not an array of host rows");
  const sweepFacts = factsFromPath(sweepPath);
  const volumeFacts = factsFromPath(volumePath);
  if (sweep.json.at && !String(sweep.json.at).startsWith(sweepFacts.at)) {
    throw new Error(`gen-payee-clusters: the sweep's own date ${sweep.json.at} is not the date in its filename`);
  }
  if (volumeFacts.sha8 !== null && !volume.sha256.startsWith(volumeFacts.sha8)) {
    throw new Error(`gen-payee-clusters: ${volumePath} hashes to ${volume.sha256}, which does not start with its name's ${volumeFacts.sha8}`);
  }
  const record = derivePayeeClusters(sweep.json.rows, volume.json);
  const derived = assertPayeeClusters(record);
  return {
    ...derived,
    source: {
      sweep: { path: sweepPath, at: sweep.json.at ?? sweepFacts.at, rows: sweep.json.rows.length, sha256: sweep.sha256 },
      volume: { path: volumePath, at: volumeFacts.at, rows: volume.json.length, sha256: volume.sha256 },
    },
    generatedBy: "scripts/gen-payee-clusters.mjs",
  };
}

/** A committed copy is a capture only if its own proof fields close; this needs no ops volume. */
export function problems(record) {
  const out = [];
  try {
    assertPayeeClusters(record);
  } catch (error) {
    out.push(error instanceof Error ? error.message : String(error));
  }
  const source = record?.source ?? {};
  for (const [name, entry] of Object.entries({ sweep: source.sweep, volume: source.volume })) {
    if (!entry || typeof entry.path !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(String(entry.at))) out.push(`source.${name} has no path and date`);
    if (!/^[0-9a-f]{64}$/.test(String(entry?.sha256))) out.push(`source.${name}.sha256 is not a 64-hex digest`);
    if (!Number.isInteger(entry?.rows) || entry.rows <= 0) out.push(`source.${name}.rows is not a positive integer`);
  }
  if (record?.population?.hostsWithReceivablePayee > record?.population?.volumeRows) out.push("more payee hosts than volume rows");
  return out;
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("gen-payee-clusters: the committed copy is missing");
      process.exit(1);
    }
    const record = JSON.parse(readFileSync(OUT, "utf8"));
    const found = problems(record);
    if (found.length > 0) {
      for (const problem of found) console.error(`  FAIL ${problem}`);
      process.exit(1);
    }
    console.log(
      `gen-payee-clusters: ok — ${record.population.clusters.toLocaleString("en-US")} clusters over ` +
        `${record.population.hostsWithReceivablePayee.toLocaleString("en-US")} hosts, top 10 ` +
        `${(record.income7dUsd.topTenShare * 100).toFixed(1)}% of $${record.income7dUsd.totalUsd.toLocaleString("en-US")}`,
    );
    process.exit(0);
  }
  const value = (flag) => {
    const index = process.argv.indexOf(flag);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  const sweepPath = value("--sweep");
  const volumePath = value("--volume");
  if (!sweepPath || !volumePath) {
    console.error("gen-payee-clusters: pass --sweep <host-sweep.json> --volume <observatory capture .json.gz>, or --check");
    process.exit(2);
  }
  try {
    const record = build({ sweepPath: resolve(sweepPath), volumePath: resolve(volumePath) });
    writeFileSync(OUT, `${JSON.stringify(record, null, 1)}\n`);
    console.log(
      `gen-payee-clusters: wrote ${record.population.clusters} clusters from ${record.source.sweep.path} + ${record.source.volume.path}`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

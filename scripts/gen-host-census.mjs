#!/usr/bin/env node
/**
 * Generate the census host payee rows (#1305) from the committed discovery snapshot and census host list.
 *
 *   node scripts/gen-host-census.mjs            # write apps/console/src/lib/host-census.generated.json
 *   node scripts/gen-host-census.mjs --check    # re-derive; exit 1 when the committed artefact drifted
 *
 * The input is the dated discovery-index snapshot (#1286) plus the dated census host list. It never reads
 * the network and never invents a payee: hosts neither index lists keep `payee_count: null`, `payee_set: null`
 * and `top_payee: null`. The observatory's `payoutAddressShared` boolean is not a payee set and is not read.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { deriveHostCensus, validateHostCensus } from "./lib/host-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_DIR = join(ROOT, "data/discovery-index");
const OUTPUT = join(ROOT, "apps/console/src/lib/host-census.generated.json");
const CHECK = process.argv.includes("--check");

function newest(dir, pattern) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((name) => pattern.test(name)).sort();
  return files.length > 0 ? join(dir, files.at(-1)) : null;
}

const snapshotPath = newest(SNAPSHOT_DIR, /^\d{4}-\d{2}-\d{2}\.json\.gz$/);
const hostsPath = newest(SNAPSHOT_DIR, /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/);
if (!snapshotPath) {
  console.error(`gen-host-census: no dated discovery snapshot in ${SNAPSHOT_DIR}`);
  process.exit(2);
}
if (!hostsPath) {
  console.error(`gen-host-census: no dated census-hosts file in ${SNAPSHOT_DIR}`);
  process.exit(2);
}

const snapshot = JSON.parse(gunzipSync(readFileSync(snapshotPath)).toString("utf8"));
const censusHosts = JSON.parse(readFileSync(hostsPath, "utf8"));
const record = deriveHostCensus({
  snapshot,
  censusHosts,
  at: snapshot.at,
  hostSource: relative(ROOT, hostsPath),
  snapshotPath: relative(ROOT, snapshotPath),
});
const problems = validateHostCensus(record);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-host-census: ${problem}`);
  console.error(`gen-host-census: derived record is invalid — ${problems.length} problem(s)`);
  process.exit(1);
}

const text = `${JSON.stringify(record, null, 2)}\n`;
if (CHECK) {
  if (!existsSync(OUTPUT)) {
    console.error("gen-host-census: the artefact is missing — run `node scripts/gen-host-census.mjs`");
    process.exit(1);
  }
  if (readFileSync(OUTPUT, "utf8") !== text) {
    console.error("gen-host-census: host-census.generated.json does not re-derive from the discovery snapshot and census hosts");
    console.error("gen-host-census: re-run `node scripts/gen-host-census.mjs` and review the diff");
    process.exit(1);
  }
  console.log(
    `gen-host-census: ok — ${record.summary.hosts_with_payee_set.toLocaleString("en-US")} of ${record.summary.hosts.toLocaleString("en-US")} census hosts carry a payee set; ` +
      `${record.summary.distinct_payees.toLocaleString("en-US")} distinct payees; ${record.summary.shared_payees.toLocaleString("en-US")} payees shared across hosts`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT, text);
console.log(
  `gen-host-census: wrote ${record.summary.hosts_with_payee_set.toLocaleString("en-US")} hosts with payees, ` +
    `${record.summary.distinct_payees.toLocaleString("en-US")} distinct payees, ${record.summary.shared_payees.toLocaleString("en-US")} shared payees → ${relative(ROOT, OUTPUT)}`,
);

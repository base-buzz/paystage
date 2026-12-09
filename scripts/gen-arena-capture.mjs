#!/usr/bin/env node
/**
 * Build the arena's dated two-capture file: the observatory's 7-day USDC-transfer count per host on
 * two days, and the change between them.
 *
 *   node scripts/gen-arena-capture.mjs \
 *     --baseline apps/console/src/lib/listings.generated.json \
 *     --current /work/ops/docs/state/market-snapshots/2026-12-06-453d19154d458600.json.gz \
 *     --from 2026-12-01 --to 2026-12-06 \
 *     --out apps/console/src/lib/arena-capture.generated.json
 *
 * Why two captures and not one: a percentage needs a previous number. The arena prints `+x%` / `−y%`
 * only where two real captures exist, and prints nothing where they do not. The file is committed, so
 * the deployed page never reads `/work/ops`; the two source paths are recorded in the output for the
 * reader who wants to re-run this.
 *
 * The baseline is the committed listings snapshot (the same observatory file the page already prints)
 * and the current side is a stored observatory snapshot. Both carry `transfers7d`; a host absent from
 * either side is omitted rather than given a fabricated zero.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const baseline = arg("baseline");
const current = arg("current");
const from = arg("from");
const to = arg("to");
const out = arg("out");
if (!baseline || !current || !from || !to || !out) {
  console.error("usage: gen-arena-capture.mjs --baseline <file> --current <file.gz|file> --from <date> --to <date> --out <file>");
  process.exit(2);
}

const readJson = (path) => {
  const buf = readFileSync(path);
  return JSON.parse(path.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8"));
};
const number = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const baselineRaw = readJson(baseline);
const baselineRows = Array.isArray(baselineRaw) ? baselineRaw : (baselineRaw.listings ?? []);
const currentRows = readJson(current);
if (!Array.isArray(baselineRows) || !Array.isArray(currentRows)) {
  console.error("gen-arena-capture: both sides must carry a row array");
  process.exit(2);
}

const previous = new Map();
for (const row of baselineRows) {
  if (!row.host) continue;
  const n = number(row.transfers7d);
  if (n !== null) previous.set(row.host.toLowerCase(), n);
}
const latest = new Map();
for (const row of currentRows) {
  if (!row.host) continue;
  const n = number(row.transfers7d);
  if (n !== null) latest.set(row.host.toLowerCase(), n);
}

const byHost = {};
for (const [host, before] of previous) {
  if (before <= 0) continue; // a change from zero has no percentage; omit rather than print Infinity
  const after = latest.get(host);
  if (after === null || after === undefined) continue; // no second capture: no delta, not a zero
  const deltaPct = Math.round(((after - before) / before) * 1000) / 10;
  byHost[host] = { transfers7d: after, previousTransfers7d: before, deltaPct };
}

const outDoc = {
  generatedAt: new Date().toISOString(),
  from,
  to,
  definition:
    "The observatory's 7-day USDC transfers to payout addresses per host, captured on two dates. deltaPct = (to − from) / from × 100, rounded to one decimal. A host missing from either capture has no entry; a change from zero is omitted because it has no percentage.",
  source: { baseline, current },
  hosts: Object.keys(byHost).length,
  byHost,
};
writeFileSync(out, `${JSON.stringify(outDoc)}\n`);
console.log(`arena-capture: ${outDoc.hosts} hosts · ${from} → ${to} · wrote ${out}`);

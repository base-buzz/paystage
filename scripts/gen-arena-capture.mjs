#!/usr/bin/env node
/**
 * Build the arena's dated two-capture file: the observatory's 7-day USDC-transfer count per host on
 * two days, and the change between them — **only where the two captures share a `checkedAt` window** (#1123).
 *
 *   node scripts/gen-arena-capture.mjs \
 *     --baseline apps/console/src/lib/listings.generated.json \
 *     --current /work/ops/docs/state/market-snapshots/2026-12-14-260f35c2bef1cbf6.json.gz \
 *     --from 2026-12-01 --to 2026-12-14 \
 *     --out apps/console/src/lib/arena-capture.generated.json
 *
 * Why two captures and not one: a percentage needs a previous number. But a host's `transfers7d` is a seven-day
 * count whose window end is the row's `checkedAt` date. If that date moved between the captures, subtracting the
 * two counts compares two different weeks — a period change, not growth (R329). This generator therefore emits
 * `deltaPct` only for hosts whose two rows carry the same `checkedAt` date, and records the two groups
 * (`window-ended-unchanged` / `window-moved`) with their medians and populations. A host with a missing
 * `checkedAt` on either side is counted as `window-unknown` and quoted no change at all.
 *
 * The file is committed, so the deployed page never reads `/work/ops`; the two source paths are recorded in the
 * output for the reader who wants to re-run this.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { buildArenaCapture } from "./lib/arena-capture.mjs";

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

let baselineRaw;
let currentRows;
try {
  baselineRaw = readJson(baseline);
  currentRows = readJson(current);
} catch (error) {
  console.error(`gen-arena-capture: cannot read input (${error instanceof Error ? error.message : String(error)})`);
  process.exit(2);
}
const baselineRows = Array.isArray(baselineRaw) ? baselineRaw : (baselineRaw.listings ?? []);
if (!Array.isArray(baselineRows) || !Array.isArray(currentRows)) {
  console.error("gen-arena-capture: both sides must carry a row array");
  process.exit(2);
}

const outDoc = buildArenaCapture({
  baselineRows,
  currentRows,
  from,
  to,
  source: { baseline, current },
});
writeFileSync(out, `${JSON.stringify(outDoc)}\n`);

const unchanged = outDoc.windowGroups["window-ended-unchanged"];
const moved = outDoc.windowGroups["window-moved"];
const unknown = outDoc.windowComparison.windowUnknown;
const fmt = (group) => `n=${group.n}${group.medianChangePct === null ? " median not computed" : ` median ${group.medianChangePct}%`}`;
console.log(
  `arena-capture: ${outDoc.hosts} hosts · ${from} → ${to} · window-ended-unchanged ${fmt(unchanged)} · window-moved ${fmt(moved)} · window-unknown n=${unknown.n} · wrote ${out}`,
);

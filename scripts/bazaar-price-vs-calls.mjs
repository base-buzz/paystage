#!/usr/bin/env node
/**
 * The advertised-price vs 30-day-calls correlation, rebuilt after the ops producer was lost (#1947).
 *
 * The ops script (`/work/ops/bin/bazaar-price-vs-calls.mjs`) and `docs/state/price-vs-calls.json` were in the ops tree
 * emptied on 2026-11-28. This runs the same walk on the public CDP discovery index: every page, the first Base-USDC
 * accept on each resource, de-duplicated by resource URL, `quality.l30DaysTotalCalls` against the advertised
 * USDC price (atomic / 1e6). Spearman's rho uses average ranks for ties.
 *
 *   node scripts/bazaar-price-vs-calls.mjs       # writes docs/state/price-vs-calls.json
 *
 * `n` is the number of resources that carried both a Base-USDC price and a readable call counter; the walk's own
 * reported total is recorded beside it so the sample cannot be mistaken for the whole index.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { baseUsdcAccept, walkCatalogue } from "./lib/bazaar-discovery.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/price-vs-calls.json");

/** Average ranks for ties. */
function ranks(values) {
  const order = values.map((value, index) => index).sort((a, b) => values[a] - values[b]);
  const result = new Array(values.length);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && values[order[end + 1]] === values[order[start]]) end += 1;
    const average = (start + end) / 2 + 1;
    for (let index = start; index <= end; index += 1) result[order[index]] = average;
    start = end + 1;
  }
  return result;
}

function spearman(x, y) {
  const n = x.length;
  if (n === 0) return null;
  const rx = ranks(x);
  const ry = ranks(y);
  const meanX = rx.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ry.reduce((sum, value) => sum + value, 0) / n;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < n; index += 1) {
    covariance += (rx[index] - meanX) * (ry[index] - meanY);
    varianceX += (rx[index] - meanX) ** 2;
    varianceY += (ry[index] - meanY) ** 2;
  }
  if (varianceX === 0 || varianceY === 0) return null;
  return covariance / Math.sqrt(varianceX * varianceY);
}

const walk = await walkCatalogue();
const seen = new Set();
const rows = [];
for (const item of walk.items) {
  if (typeof item?.resource !== "string" || seen.has(item.resource)) continue;
  seen.add(item.resource);
  const accept = baseUsdcAccept(item);
  if (!accept) continue;
  const calls = Number(item?.quality?.l30DaysTotalCalls);
  const atomic = Number(accept.amount ?? accept.maxAmountRequired);
  if (!Number.isFinite(calls) || !Number.isFinite(atomic) || atomic <= 0) continue;
  rows.push({ resource: item.resource, priceUsd: atomic / 1e6, calls30d: calls });
}
if (rows.length < 3) {
  console.error(`bazaar-price-vs-calls: only ${rows.length} priced Base-USDC resources with calls — refusing to report a rank correlation`);
  process.exit(1);
}

const rho = spearman(
  rows.map((row) => row.priceUsd),
  rows.map((row) => row.calls30d),
);
if (rho === null) {
  console.error("bazaar-price-vs-calls: price or calls has no variance — refusing to report a rank correlation");
  process.exit(1);
}

const snapshot = {
  measuredAt: walk.fetchedAt,
  source: walk.url,
  walk: {
    pagesRead: walk.pagesRead,
    pageSize: walk.limit,
    entriesRead: walk.items.length,
    totalReported: walk.totalReported,
  },
  definition: {
    population: "unique Base-USDC resources in the CDP Bazaar discovery index with both an advertised price and quality.l30DaysTotalCalls",
    price: "the first eip155:8453 USDC accept's amount / 1e6",
    calls: "quality.l30DaysTotalCalls",
    dedupe: "resource URL",
    correlation: "Spearman rank correlation, average ranks for ties",
  },
  primary: {
    spearmanCallsVsPrice: { rho, n: rows.length },
  },
  sample: {
    resources: rows.length,
  },
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `bazaar-price-vs-calls: wrote ${OUT} — Spearman rho ${rho.toFixed(6)} over ${rows.length} Base-USDC resources ` +
    `from ${walk.items.length} entries read`,
);

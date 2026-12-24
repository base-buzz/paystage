#!/usr/bin/env node
/**
 * The busiest Bazaar entry, measured from the repo-side discovery walk (#1947).
 *
 * The ops producer (`/work/ops/bin/bazaar-rank-snapshot.mjs`) and its `docs/state/bazaar-rank-<date>.json` output were
 * lost with the 2026-11-28 empty ops tree, so the 30-day measurement on `apps/console/src/app/lists/page.tsx` could
 * not be refreshed. This reconstructs the snapshot: one full CDP discovery walk, ranked by
 * `quality.l30DaysTotalCalls`, the top 100 written with rank, host and the published Base-USDC ask.
 *
 *   node scripts/bazaar-rank-snapshot.mjs        # writes docs/state/bazaar-rank-<UTC date>.json
 *
 * The value is what the API reported for the busiest entry in the walk; no filter is applied to hide a large counter,
 * and the population sentence in `docs/state/measurements.json` states the walk and the top-100 rank it came from.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { baseUsdcAccept, walkCatalogue } from "./lib/bazaar-discovery.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOP = 100;

const walk = await walkCatalogue();
const ranked = walk.items
  .filter(
    (item) =>
      typeof item?.resource === "string" &&
      Number.isFinite(Number(item?.quality?.l30DaysTotalCalls)) &&
      Number(item.quality.l30DaysTotalCalls) > 0,
  )
  .sort(
    (left, right) =>
      Number(right.quality.l30DaysTotalCalls) - Number(left.quality.l30DaysTotalCalls) ||
      String(left.resource).localeCompare(String(right.resource)),
  );
if (ranked.length === 0) {
  console.error("bazaar-rank-snapshot: the walk returned no entry with a positive l30DaysTotalCalls — refusing to publish a rank");
  process.exit(1);
}

const hostOf = (item) => {
  try {
    return new URL(item.resource).host;
  } catch {
    return null;
  }
};
const entries = ranked.slice(0, TOP).map((item, index) => {
  const accept = baseUsdcAccept(item);
  const atomic = accept ? Number(accept.amount ?? accept.maxAmountRequired) : NaN;
  return {
    rank: index + 1,
    resource: item.resource,
    host: hostOf(item),
    calls30d: Number(item.quality.l30DaysTotalCalls),
    advertisedPriceUsd: Number.isFinite(atomic) ? atomic / 1e6 : null,
  };
});
const busiest = entries[0];
const date = walk.fetchedAt.slice(0, 10);
const snapshot = {
  measuredAt: walk.fetchedAt,
  date,
  source: walk.url,
  pagesRead: walk.pagesRead,
  pageSize: walk.limit,
  catalogueEntriesRead: walk.items.length,
  catalogueTotalReported: walk.totalReported,
  rankingField: "quality.l30DaysTotalCalls",
  sampleSize: entries.length,
  busiestEntry: busiest,
  entries,
};

const out = join(ROOT, "docs/state", `bazaar-rank-${date}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `bazaar-rank-snapshot: wrote ${out} — busiest ${busiest.calls30d.toLocaleString("en-US")} calls/30d at ${busiest.resource} ` +
    `(top ${entries.length} of ${walk.items.length} entries read)`,
);

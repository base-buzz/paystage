#!/usr/bin/env node
/**
 * Sample the Bazaar demand counter the /lab page renders (#375), from the repo instead of the deleted ops collector.
 *
 * The old producer (`/work/ops/bin/bazaar-demand.mjs`) wrote `/work/ops/docs/state/bazaar-demand.json`; that tree was
 * emptied on 2026-11-28 and the refresh in #1947 could not run its documented command. This is the same measurement:
 * the first five pages of 100 from the CDP discovery endpoint, in the API's own order, summing
 * `quality.l30DaysTotalCalls`. The note travels verbatim with the number — calls, not settled payments, and not
 * revenue — and `scripts/gen-bazaar-demand.mjs` refuses a state file that lost it.
 *
 *   node scripts/bazaar-demand.mjs        # writes docs/state/bazaar-demand.json
 *
 * A page that fails aborts the run; a short page is recorded with its actual count rather than padded.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchSample, median } from "./lib/bazaar-discovery.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/bazaar-demand.json");

const sample = await fetchSample({ pages: 5, perPage: 100 });
if (sample.items.length === 0) {
  console.error("bazaar-demand: the discovery sample returned no resources — refusing to publish an empty counter");
  process.exit(1);
}

const calls = sample.items
  .map((item) => Number(item?.quality?.l30DaysTotalCalls))
  .filter((value) => Number.isFinite(value));
if (calls.length === 0) {
  console.error("bazaar-demand: no sampled resource carries a numeric quality.l30DaysTotalCalls — refusing to publish a zero");
  process.exit(1);
}

const uniquePayers = sample.items
  .map((item) => Number(item?.quality?.l30DaysUniquePayers))
  .filter((value) => Number.isFinite(value))
  .reduce((sum, value) => sum + value, 0);

const snapshot = {
  measuredAt: sample.fetchedAt,
  sampledFrom: `${sample.url} (first ${sample.pagesRead} page(s) of ${sample.perPage}, in the API's own order)`,
  pagesRead: sample.pagesRead,
  resources: sample.items.length,
  withCounters: calls.length,
  totalCalls30d: calls.reduce((sum, value) => sum + value, 0),
  uniquePayers30d: uniquePayers,
  medianCalls30d: median(calls),
  note: "calls, not settled payments, and not revenue — the field is l30DaysTotalCalls and the docs do not define whether refused or retried calls count",
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `bazaar-demand: wrote ${OUT} — ${snapshot.resources} resource(s) over ${snapshot.pagesRead} page(s), ` +
    `${snapshot.totalCalls30d.toLocaleString("en-US")} calls/30d, ${snapshot.withCounters} with counters`,
);

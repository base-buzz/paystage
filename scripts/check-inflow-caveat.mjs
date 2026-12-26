#!/usr/bin/env node
/**
 * Every income figure says it is USDC inflow, not x402 revenue (#1792).
 *
 * `income7dUsd` is every USDC receipt to a payout address, whatever the source, so a page that prints
 * it as "income" or "revenue" without the caveat publishes a number a reader will read as x402
 * earnings. This guard reuses the earnings-surface scan from #813 (`.tsx` files under
 * `apps/console/src` that print an income field or import an income figure) and requires each one to
 * carry the caveat: either `data-inflow-caveat` or the shared `INFLOW_CAVEAT` sentence.
 *
 * It also checks the two claims the row makes about the figure itself:
 *
 *   1. the `income7dUsd` definition in `market-inflow.ts` says the field includes non-x402 inflows;
 *   2. every host row in the band capture carries a per-transfer figure and, where a price exists,
 *      the price it is compared with — so no row can print an average with nothing beside it.
 *
 * Static, no network. Exit 0 pass · 1 fail.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { earningsSurfaces } from "./check-income-per-payee.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const readText = (path) => readFileSync(join(ROOT, path), "utf8");

/** The marker a surface renders, or the shared constant it interpolates. */
export const CAVEAT_MARKERS = ["data-inflow-caveat", "INFLOW_CAVEAT", "inflowCaveatSentence("];

/** The clauses the definition sentence must contain, because each is a claim the row makes. */
export const DEFINITION_CLAUSES = ["USDC inflow", "whatever the source", "per payee", "repeated on each host"];

/** The files a caveat is required on. Exported so the test can feed a warning-less fixture. */
export function caveatMissing(text) {
  if (CAVEAT_MARKERS.some((marker) => text.includes(marker))) return [];
  return CAVEAT_MARKERS;
}

export function checkInflowCaveat() {
  // 1. Every earnings surface carries the caveat.
  const surfaces = earningsSurfaces();
  if (surfaces.length === 0) throw new Error("no earnings surface was found — the caveat guard covers nothing");
  const unlabelled = [];
  for (const file of surfaces) {
    // `earningsSurfaces()` returns absolute paths; the report wants them repo-relative.
    if (caveatMissing(readFileSync(file, "utf8")).length > 0) unlabelled.push(file.replace(`${ROOT}/`, ""));
  }
  if (unlabelled.length > 0) {
    throw new Error(`income figures without the USDC-inflow caveat: ${unlabelled.join(", ")}`);
  }

  // 2. The definition states the field includes non-x402 inflows.
  const definition = readText("apps/console/src/lib/market-inflow.ts");
  for (const clause of DEFINITION_CLAUSES) {
    if (!definition.includes(clause)) throw new Error(`the income7dUsd definition does not say "${clause}"`);
  }
  if (!/INCOME7DUSD_INCLUDES_NON_X402\s*=\s*true/.test(definition)) {
    throw new Error("the income7dUsd definition does not state that non-x402 inflows are included");
  }

  // 3. Every captured row can carry its per-transfer average, and a priced row carries its price.
  const capture = read("apps/console/src/lib/market-inflow-band.generated.json");
  if (!Array.isArray(capture.providers) || capture.providers.length === 0) throw new Error("the band capture has no rows");
  let priced = 0;
  for (const row of capture.providers) {
    if (!(row.transfers7d > 0) || !(row.income7dUsd > 0)) {
      throw new Error(`${row.host} has no per-transfer average (transfers ${row.transfers7d}, inflow ${row.income7dUsd})`);
    }
    if (row.cheapestUsd !== null) priced += 1;
  }
  if (priced === 0) throw new Error("no row in the band capture has an advertised price — the band is untested by this data");

  return { surfaces: surfaces.length, rows: capture.providers.length, priced, at: capture.at };
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const summary = checkInflowCaveat();
    console.log(
      `check-inflow-caveat: ok — ${summary.surfaces} earnings surfaces carry the USDC-inflow caveat; ` +
        `${summary.rows.toLocaleString("en-US")} band rows (${summary.priced.toLocaleString("en-US")} priced) from the ${summary.at} capture`,
    );
  } catch (error) {
    console.error(`check-inflow-caveat: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

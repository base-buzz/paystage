#!/usr/bin/env node
/**
 * #1705 — generate the census price field: the seller's 402 accept beside the advertised page price.
 *
 * The input is the committed 2026-12-19 host sweep, which is the only capture holding both the
 * observatory's `pagePrice` and the host's own `accepts[]` for the same host. This script derives
 * the record through `scripts/lib/census-price-accept.mjs` and writes it to
 * `apps/console/src/lib/census-price-accept.generated.json`, so the page reads committed bytes and
 * never the sweep itself.
 *
 *   node scripts/gen-census-price-accept.mjs           # write the artefact
 *   node scripts/gen-census-price-accept.mjs --check   # exit 1 when the committed artefact drifted
 *
 * Offline: no network, no ops volume. Exit 0 written/in step · 1 drifted or refused · 2 unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveCensusPrice } from "./lib/census-price-accept.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SWEEP = join(ROOT, "docs/state/host-sweep-2026-12-19.json");
export const OUTPUT = join(ROOT, "apps/console/src/lib/census-price-accept.generated.json");

function readSweep(path) {
  if (!existsSync(path)) {
    console.error(`census-price-accept: no sweep at ${path}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`census-price-accept: the sweep is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function main() {
  const check = process.argv.includes("--check");
  const sweep = readSweep(SWEEP);
  let record;
  try {
    record = deriveCensusPrice(sweep);
  } catch (error) {
    console.error(`census-price-accept: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const text = `${JSON.stringify(record, null, 2)}\n`;
  const p = record.population;
  const line =
    `census-price-accept: ${p.hostsWithBoth.toLocaleString("en-US")} hosts hold both figures; ` +
    `${p.agrees.toLocaleString("en-US")} agree, ${p.differs.toLocaleString("en-US")} differ ` +
    `(${p.pageHigher} page-higher, ${p.pageLower} page-lower of which ${p.pageZero} are page 0, ${p.pageBetween} page-between); ` +
    `${p.networkVarying.toLocaleString("en-US")} price differently by accept network`;
  if (check) {
    if (!existsSync(OUTPUT)) {
      console.error(`census-price-accept: ${OUTPUT} is missing`);
      process.exit(1);
    }
    if (readFileSync(OUTPUT, "utf8") !== text) {
      console.error("census-price-accept: the committed artefact is out of step with the sweep");
      process.exit(1);
    }
    console.log(`${line} (committed artefact in step)`);
    return;
  }
  writeFileSync(OUTPUT, text);
  console.log(line);
}

main();

#!/usr/bin/env node
/**
 * The payees the board's census lists, as a small generated JSON the sitemap can import.
 *
 * The console Worker cannot read `data/discovery-index/` at request time, so the newest census payee file is copied
 * into `apps/console/src/lib/sitemap-census.generated.json` as the EVM addresses the board can render a payee card
 * for. Re-run after a new census capture:
 *
 *   node scripts/gen-sitemap-census.mjs
 *
 * It is a derived copy of the census snapshot, not a second census: `at`, `source` and `file` name the snapshot it
 * came from, and only EVM addresses are kept because /seller/<address> resolves only EVM payees.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "data", "discovery-index");
const OUT = join(ROOT, "apps", "console", "src", "lib", "sitemap-census.generated.json");

const files = readdirSync(DIR).filter((name) => /^census-payees-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort();
if (files.length === 0) {
  console.error("gen-sitemap-census: no census-payees-*.json in data/discovery-index");
  process.exit(2);
}
const file = files[files.length - 1];
const snapshot = JSON.parse(readFileSync(join(DIR, file), "utf8"));
const payees = (snapshot.payees ?? []).filter((value) => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value));
const out = {
  schema: "paystage-sitemap-census/1",
  at: snapshot.at ?? null,
  source: snapshot.source ?? null,
  file,
  count: payees.length,
  payees: payees.map((value) => value.toLowerCase()).sort(),
};
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.log(`gen-sitemap-census: ${out.count} EVM payees from ${file} → ${OUT}`);

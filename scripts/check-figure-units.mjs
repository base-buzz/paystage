#!/usr/bin/env node
/**
 * The mixed-unit guard for every registered figure column (#1103).
 *
 * #1101 made the figures register carry one `unit` per entry, and #966 made `/compare/prices`
 * refuse a mixed-unit column. This check joins them into one rule over every registered column:
 *
 *  - each column's rows carry a `unitId`; two or more distinct ids in one column fail unless the
 *    column is declared `incomparable: true`;
 *  - an `incomparable` column may hold mixed units only when every row renders its own unit
 *    (`rendersUnit: true` and a non-empty unit text);
 *  - a unit we cannot map is published as "not published as one unit" and kept, never dropped;
 *  - `/compare/prices` is audited by the same rule: a product's our-price and every vendor price
 *    must share the product's `unitId`, and every incomparable row must render its unit.
 *
 *   node scripts/check-figure-units.mjs
 *   node scripts/check-figure-units.mjs --fixture <dir>   # dir/register.json, exit code proving the rule
 *
 * Exit 0 every column is one unit · 10 a mixed or unrendered unit · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { auditUnitColumns, unknownUnitRows } from "./lib/figure-units.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTER_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");
const PRICE_FILE = join(ROOT, "apps/console/src/lib/price-comparison.json");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/**
 * Audit `/compare/prices` with the same equality the register uses. A product is one column:
 * our price and its vendors must all carry the product's `unitId`. An incomparable row is its own
 * one-row column and must render the unit it is published under.
 */
export function auditPriceComparison(inputs) {
  const problems = [];
  const products = Array.isArray(inputs?.products) ? inputs.products : [];
  const incomparable = Array.isArray(inputs?.incomparable) ? inputs.incomparable : [];

  for (const product of products) {
    const id = product?.id ?? product?.name ?? "unnamed product";
    const ids = new Set();
    const seen = [
      ["our price", product?.our?.unitId],
      ...(product?.vendors ?? []).map((vendor) => [vendor?.name ?? vendor?.id ?? "vendor", vendor?.unitId]),
    ];
    for (const [member, unitId] of seen) {
      if (typeof unitId !== "string" || unitId.trim() === "") {
        problems.push(`/compare/prices "${id}": ${member} has no unitId — a unit may not be dropped`);
      } else {
        ids.add(unitId);
      }
    }
    if (product?.unitId && ids.size > 0 && (ids.size > 1 || !ids.has(product.unitId))) {
      problems.push(
        `/compare/prices "${id}": ${ids.size} unit(s) in one product column ` +
          `(${[...ids].sort().join(", ")}) — every member must carry "${product.unitId}"`,
      );
    }
  }

  for (const row of incomparable) {
    const id = row?.id ?? row?.name ?? "unnamed incomparable row";
    if (typeof row?.unitId !== "string" || row.unitId.trim() === "") {
      problems.push(`/compare/prices "${id}": incomparable row does not render a unitId`);
    }
    if (typeof row?.unit !== "string" || row.unit.trim() === "") {
      problems.push(`/compare/prices "${id}": incomparable row does not render its unit`);
    }
  }

  return problems;
}

function main() {
  const fixtureIndex = process.argv.indexOf("--fixture");
  const fixtureMode = fixtureIndex !== -1;

  let register;
  if (fixtureMode) {
    const dir = process.argv[fixtureIndex + 1];
    if (!dir) {
      console.error("figure-units: --fixture needs a directory");
      return 2;
    }
    const file = join(dir, "register.json");
    try {
      register = readJson(file);
    } catch (error) {
      console.error(`figure-units: the fixture register is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  } else {
    if (!existsSync(REGISTER_FILE)) {
      console.error("figure-units: the register is missing — run `node scripts/gen-figure-register.mjs`");
      return 2;
    }
    try {
      register = readJson(REGISTER_FILE);
    } catch (error) {
      console.error(`figure-units: the register is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }

  const figures = Array.isArray(register?.figures) ? register.figures : [];
  if (figures.length === 0) {
    console.error("figure-units: the register holds no figures — an empty register cannot enforce anything");
    return 2;
  }

  const problems = auditUnitColumns(figures);

  let priceSummary = "fixture: price comparison not audited";
  if (!fixtureMode) {
    let inputs;
    try {
      inputs = readJson(PRICE_FILE);
    } catch (error) {
      console.error(`figure-units: /compare/prices data is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    problems.push(...auditPriceComparison(inputs));
    priceSummary = `/compare/prices ${inputs.products?.length ?? 0} product column(s) and ${inputs.incomparable?.length ?? 0} incomparable row(s) stay one unit`;
  }

  const rows = figures.flatMap((entry) => entry.rows ?? []);
  const unknown = unknownUnitRows(figures).length;

  if (problems.length > 0) {
    console.error(`figure-units: ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  · ${problem}`);
    return 10;
  }

  console.log(
    `figure-units: ${figures.length} column(s), ${rows.length} row(s), every column is one unit; ` +
      `${priceSummary}; ${unknown} row(s) not published as one unit`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

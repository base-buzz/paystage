#!/usr/bin/env node
/**
 * #1196's proof: the settlement-cost guard bites on an undated figure and stays silent on a dated one.
 *
 *   node --test scripts/check-settlement-cost.test.mjs
 *
 * The deliberate failure is a page that types `0.00124` with no read date. The controls are the string
 * that carries "read 2026-12-07" and the same figure inside a comment (a comment is not a rendered claim).
 * The canonical cases prove the module cannot drop the date from the note, and that the source JSON and
 * the module cannot disagree about when the fee was read.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CANONICAL,
  SOURCE,
  checkCanonical,
  figureLabels,
  isCanonicalFile,
  scanText,
  stripComments,
} from "./check-settlement-cost.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = JSON.parse(readFileSync(join(ROOT, SOURCE), "utf8"));
const canonical = readFileSync(join(ROOT, CANONICAL), "utf8");
const LABELS = figureLabels(source);

test("trips on an undated settlement figure in a page", () => {
  const problems = scanText("const fee = 0.00124;", "apps/console/src/app/x/page.tsx", LABELS);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /0\.00124/);
  assert.match(problems[0], /no read date/);
});

test("trips on the dollar label in rendered copy with no date beside it", () => {
  const problems = scanText(
    'export const copy = "settles for $0.00124 on Base (breakeven $0.0012)";',
    "apps/console/src/app/x/page.tsx",
    LABELS,
  );
  assert.ok(problems.length >= 1, problems.join("\n"));
  assert.match(problems.join("\n"), /\$0\.00124/);
});

test("trips on a different per-settlement figure typed into a page", () => {
  const problems = scanText(
    'export const copy = "Each call settles for $0.0005 per payment";',
    "apps/console/src/app/x/page.tsx",
    LABELS,
  );
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /settles for \$0\.0005/);
});

test("passes a dated observation beside the figure", () => {
  const text =
    'export const copy = "settles for $0.00124 on Base, read 2026-12-07 from https://facilitator.payai.network/pricing";';
  assert.deepEqual(scanText(text, "apps/console/src/app/x/page.tsx", LABELS), []);
});

test("a date without a named source is not enough", () => {
  const text = 'export const copy = "$0.00124 2026-12-07";';
  assert.equal(scanText(text, "apps/console/src/app/x/page.tsx", LABELS).length, 1);
});

test("a figure in a comment is not a rendered claim", () => {
  assert.deepEqual(scanText("// $0.00124 in a comment\nconst x = 1;", "apps/console/src/lib/x.ts", LABELS), []);
  assert.equal(stripComments("/* $0.00124 */").includes("0.00124"), false);
});

test("the canonical module and its source JSON are exempt from the page scan", () => {
  assert.equal(isCanonicalFile(CANONICAL), true);
  assert.equal(isCanonicalFile(SOURCE), true);
  assert.deepEqual(scanText(canonical, CANONICAL, LABELS), []);
});

test("the canonical module keeps the read date beside the figure and agrees with its JSON", () => {
  assert.deepEqual(checkCanonical(canonical, source), []);
});

test("a note that stops printing the read date fails", () => {
  const doctored = canonical.replace("read ${SETTLEMENT_COST.readOn}", "read the provider page");
  const problems = checkCanonical(doctored, source);
  assert.ok(problems.some((problem) => /does not print SETTLEMENT_COST\.readOn/.test(problem)), problems.join("\n"));
});

test("a module and JSON that disagree about the read date fail", () => {
  const problems = checkCanonical(canonical, { ...source, readOn: "2026-12-13" });
  assert.ok(problems.some((problem) => /disagrees/.test(problem)), problems.join("\n"));
});

test("the generated block's computed fee is also refused undated", () => {
  const generated = {
    gas: { p50Wei: 5_000_000 },
    gasPerSettlement: { value: 65_000 },
    ethUsd: { value: 1478.135 },
    feeFormula: { gasMultiplier: 1.3 },
  };
  const labels = figureLabels({ usdPerPayment: 0.00124, breakevenUsd: 0.0012 }, generated);
  assert.ok(labels.includes("$0.000625"), labels.join(", "));
  assert.equal(scanText("const fee = 0.000625;", "apps/console/src/app/x/page.tsx", labels).length, 1);
});

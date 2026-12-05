/**
 * The Wisconsin pilot's parser (#721): the column-derived figures the price page publishes, proved on a committed sample.
 *
 * The real `HeirFinderCD.xlsx` is 66 MB and is not a CI input, so this test pins the arithmetic instead: the owner key is
 * LastName + FirstName + ZIP (so two rows for the same owner count once, and a different ZIP is a different owner), an
 * unparseable amount is excluded from the amount statistics but still a property row, and both percentile conventions are
 * reported rather than one being assumed. A parser that reports `0` for "no amounts" or merges two owners is red here.
 *
 * Run with `node --test scripts/r721-wisconsin-file.test.mjs` (wired into `ci-local`).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PUBLISHED_COLUMNS,
  REQUIRED_COLUMNS,
  parseAmount,
  parseCsv,
  summarize,
  summarizeCsvFile,
} from "./r721-wisconsin-hieffinder.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = join(ROOT, "scripts/fixtures/r721-wisconsin-sample.csv");

test("the published columns are the file's own header row", () => {
  assert.equal(PUBLISHED_COLUMNS.length, 14);
  assert.ok(PUBLISHED_COLUMNS.includes("LastName"));
  assert.ok(PUBLISHED_COLUMNS.includes("Zip"));
  assert.ok(PUBLISHED_COLUMNS.includes("Amount"));
  assert.deepEqual(REQUIRED_COLUMNS, ["lastname", "firstname", "zip", "amount"]);
});

test("the sample parses to the published header, not a renamed one", () => {
  const { columns, rows } = parseCsv(readFileSync(SAMPLE, "utf8"));
  assert.deepEqual(columns, PUBLISHED_COLUMNS);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].lastname, "SMITH");
  assert.equal(rows[1].amount, "$300.00");
});

test("distinct owners use last name + first name + ZIP, so one owner with two rows counts once", () => {
  const summary = summarizeCsvFile(SAMPLE);
  assert.equal(summary.propertyRows, 6);
  assert.equal(summary.distinctOwners, 4, "SMITH and DOE each hold two rows and must not be counted twice");
});

test("an unparseable amount is a property row but not an amount", () => {
  const summary = summarizeCsvFile(SAMPLE);
  assert.equal(summary.rowsWithAmount, 5);
  assert.equal(summary.rowsWithoutAmount, 1);
  assert.equal(summary.totalAmountUsd, 3095.5);
  assert.equal(parseAmount("not an amount"), null);
  assert.equal(parseAmount(""), null);
  assert.notEqual(parseAmount("not an amount"), 0, "unparseable must not read as $0");
});

test("both percentile conventions are reported, and they differ", () => {
  const summary = summarizeCsvFile(SAMPLE);
  assert.equal(summary.median.nearestRank, 300);
  assert.equal(summary.median.interpolated, 300);
  assert.equal(summary.p90.nearestRank, 1595);
  assert.equal(summary.p90.interpolated, 1377.2);
});

test("a sheet missing the owner key is refused rather than summarised", () => {
  assert.throws(() => summarize([{ amount: "$1" }], ["amount"]), /missing/);
  assert.throws(() => summarize([{ lastname: "A", firstname: "B", zip: "1", amount: "" }], ["lastname", "firstname", "zip"]), /missing/);
});

#!/usr/bin/env node
/**
 * #1104's proof: the numeric-boundary guard bites on the shapes it exists for and stays silent on the
 * decoders. Run with `node --test scripts/check-numeric-decode.test.mjs`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { scanSource } from "./check-numeric-decode.mjs";

const FILE = "apps/console/src/lib/fixture.ts";

test("trips on Number(row.amount_usdc)", () => {
  const violations = scanSource("const amount = Number(row.amount_usdc);", FILE);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "row-coercion");
  assert.equal(violations[0].line, 1);
});

test("trips on the shorter row alias and on parseFloat", () => {
  assert.equal(scanSource("sum + Number(r.accepts)", FILE).length, 1);
  assert.equal(scanSource("const n = parseFloat(row.price_micro_usd);", FILE).length, 1);
});

test("passes when the same field goes through the decoder", () => {
  assert.deepEqual(
    scanSource("const amount = asAmount(row.amount_usdc);\nconst accepts = asCount(row.accepts);", FILE),
    [],
  );
});

test("does not mistake isNumber() for a coercion", () => {
  assert.deepEqual(scanSource("const ok = isNumber(row.cheapestUsd);", FILE), []);
});

test("trips on a mixed numeric row type", () => {
  const violations = scanSource("interface Row { amount_usdc: string | number | null }", FILE);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "mixed-row-type");
});

test("accepts the shape the query actually produces, and unknown until decoded", () => {
  assert.deepEqual(scanSource("interface Row { amount_usdc: string | null }", FILE), []);
  assert.deepEqual(scanSource("interface Row { accepts?: unknown }", FILE), []);
});

test("trips on a local numeric() decoder outside lib/numeric.ts", () => {
  const violations = scanSource("function numeric(value) { return Number(value); }", FILE);
  assert.ok(violations.some((v) => v.rule === "local-decoder"));
  assert.ok(scanSource("const numeric = (value) => Number(value);", FILE).some((v) => v.rule === "local-decoder"));
});

test("does not mistake a variable named numeric for a decoder", () => {
  assert.deepEqual(scanSource("const numeric = row.metrics.find((metric) => metric.numeric);", FILE), []);
});

test("exempts the decoder itself", () => {
  const source = "export function asAmount(value) { return Number(value); }\ninterface Row { amount_usdc: string | number }";
  assert.deepEqual(scanSource(source, "apps/console/src/lib/numeric.ts"), []);
});

/**
 * Fixtures for the market-count-unit guard (#1117).
 *
 * The row's exact proof: "1,310 sellers" fails while "1,310 identical-figure groups" passes;
 * a percentile without a population fails while one over a stated population passes; the board's
 * "hosts, not sellers" sentences stay allowed.
 *
 *   node --test scripts/check-market-count-units.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MARKET_COUNT_UNITS,
  findUnitlessSellerCounts,
  findUnpopulatedPercentiles,
  scanText,
} from "./lib/market-count-units.mjs";

test("the four units are the ones the row names", () => {
  assert.deepEqual(MARKET_COUNT_UNITS, [
    "host listings",
    "identical-figure groups",
    "payee addresses",
    "shipping payees",
  ]);
});

test('"1,310 sellers" fails and "1,310 identical-figure groups" passes', () => {
  const bad = findUnitlessSellerCounts("1,310 sellers");
  assert.equal(bad.length, 1);
  assert.equal(bad[0].rule, "seller-count-without-unit");
  assert.equal(bad[0].phrase, "1,310 sellers");

  const approximate = findUnitlessSellerCounts("~1,310 sellers");
  assert.equal(approximate.length, 1);

  assert.deepEqual(findUnitlessSellerCounts("1,310 identical-figure groups"), []);
  assert.deepEqual(findUnitlessSellerCounts("4,723 host listings"), []);
  assert.deepEqual(findUnitlessSellerCounts("2,361 payee addresses"), []);
  assert.deepEqual(findUnitlessSellerCounts("308 shipping payees"), []);
});

test("a unit in the same sentence rescues a sellers count, but one in the next sentence does not", () => {
  assert.deepEqual(
    findUnitlessSellerCounts("1,310 sellers across 4,723 host listings, after the proxy join."),
    [],
  );
  const next = findUnitlessSellerCounts("1,310 sellers. Separately, 4,723 host listings were priced.");
  assert.equal(next.length, 1);
});

test("generic seller prose and the board's hosts-not-sellers sentences are not counts", () => {
  for (const phrase of [
    "402board ranks x402 sellers by attributed settlements on Base.",
    "These are hosts, not sellers — the distinct-payee count is published above.",
    "A host listing is not a seller, and this is not a seller count.",
    "not two sellers; one address written two ways.",
    "A seller with no settlement is labelled no settlement attributed.",
  ]) {
    assert.deepEqual(findUnitlessSellerCounts(phrase), [], phrase);
  }
});

test("a percentile without a population fails; one over its population passes", () => {
  for (const phrase of [
    "p90 is $0.03.",
    "The p50 is $0.005 and the p90 is $0.05.",
    "median $0.005 over the market.",
  ]) {
    const problems = findUnpopulatedPercentiles(phrase);
    assert.ok(problems.length > 0, `expected a failure for: ${phrase}`);
    assert.equal(problems[0].rule, "percentile-without-population");
  }

  for (const phrase of [
    "p90 is $0.03 over ~1,310 identical-figure groups.",
    "p90 call (priced host listings) is $0.05.",
    "Across those 4,723 host listings the median cheapest call is $0.005, p90 is $0.05.",
    "The percentile columns above are the market's, over every priced host listing.",
  ]) {
    assert.deepEqual(findUnpopulatedPercentiles(phrase), [], phrase);
  }
});

test("scanText reports both rules over one surface", () => {
  const problems = scanText("1,310 sellers. p90 is $0.03. 1,310 identical-figure groups.");
  assert.equal(problems.length, 2);
  assert.deepEqual(
    problems.map((problem) => problem.rule).sort(),
    ["percentile-without-population", "seller-count-without-unit"],
  );
});

test("comments are not published copy", () => {
  const source = [
    "// 1,310 sellers and p90 is $0.03 in a comment",
    "/**",
    " * 1,310 sellers in a JSDoc comment",
    " */",
    "export const x = '1,310 identical-figure groups over 4,723 host listings';",
  ].join("\n");
  assert.deepEqual(scanText(source), []);
});

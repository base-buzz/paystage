/**
 * The price shape map (#466): one fixture per shape, each mapped to its expected atomic amount, and a row that matches
 * no shape stays **unknown** rather than becoming a number.
 *
 * Run with `node --test scripts/price-shape.test.mjs` (wired into `ci-local`).
 *
 * Why a fixture per shape rather than only the shapes the 2026-11-27 probe happened to see: the extractor is what turns
 * a seller's challenge into a published price comparison. A legacy v1 seller sending `maxAmountRequired`, or a seller
 * sending a `$0.02` display string, must not be read as free or read as a different amount — and the only way to keep
 * that true when no current seller uses the shape is to pin it with a fixture. The observed counts are re-derived from
 * the probe rows by `scripts/derive-census.mjs`, so this test and the page cannot disagree about which shapes exist.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PRICE_ABSENT, PRICE_UNKNOWN, extractAtomicPrice } from "./lib/price-shape.mjs";
import { deriveCheckedSellersCensus } from "./lib/census.mjs";

const HERE = import.meta.dirname;
const FIXTURES = join(HERE, "fixtures/prices");

function fixture(name) {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

/** The shape map as a table: fixture -> shape id -> expected atomic amount. */
const CASES = [
  { fixture: "accepts-amount", shape: "accepts[0].amount", atomic: "20000" },
  { fixture: "accepts-maxAmountRequired", shape: "accepts[0].maxAmountRequired", atomic: "20000" },
  { fixture: "price-atomic", shape: "price (atomic)", atomic: "20000" },
  { fixture: "price-usd-display", shape: "price ($ display)", atomic: "20000" },
  { fixture: "absent", shape: PRICE_ABSENT, atomic: null },
  { fixture: "unknown", shape: PRICE_UNKNOWN, atomic: null },
];

for (const testCase of CASES) {
  test(`fixture ${testCase.fixture} maps to ${testCase.shape} = ${testCase.atomic}`, () => {
    const result = extractAtomicPrice(fixture(testCase.fixture));
    assert.equal(result.shape, testCase.shape);
    assert.equal(result.atomic, testCase.atomic);
    // An atomic amount is a string, never a JSON number: `20000` is 20,000 units and must not be re-typed as a float.
    if (result.atomic !== null) assert.equal(typeof result.atomic, "string");
  });
}

test("a price that matches no shape is unknown, not a number, and not zero", () => {
  const result = extractAtomicPrice(fixture("unknown"));
  assert.equal(result.shape, PRICE_UNKNOWN);
  assert.equal(result.atomic, null);
  assert.notEqual(result.atomic, 0);
  assert.notEqual(result.atomic, "0");
});

test("a challenge that carries no price key is absent, not unknown", () => {
  const result = extractAtomicPrice(fixture("absent"));
  assert.equal(result.shape, PRICE_ABSENT);
  assert.equal(result.atomic, null);
});

test("the 2026-11-27 probe decodes 96 challenges, reads 96 prices and matches 96 advertisements", () => {
  const probe = JSON.parse(
    gunzipSync(readFileSync(join(HERE, "fixtures/checked-sellers-probe-2026-11-27.json.gz"))).toString("utf8"),
  );
  const derived = deriveCheckedSellersCensus(probe).priceShapes;
  assert.equal(derived.measured, 96);
  assert.equal(derived.compared, 96);
  assert.equal(derived.matched, 96);
  assert.equal(derived.unknown.length, 0);
  assert.equal(derived.shapes["accepts[0].amount"], 96);
});

test("a probe row in no known shape lands in unknown rather than shrinking the denominator", () => {
  const probe = {
    verifiedOn: "2026-11-27",
    rows: [
      {
        host: "known.example",
        resource: "https://known.example/x",
        advertisedPriceAtomic: "20000",
        challenge_headers: {
          "payment-required": Buffer.from(JSON.stringify({ accepts: [{ amount: "20000" }] })).toString("base64"),
        },
      },
      {
        host: "unknown.example",
        resource: "https://unknown.example/x",
        advertisedPriceAtomic: "20000",
        challenge_headers: {
          "payment-required": Buffer.from(JSON.stringify({ accepts: [{ amount: "about two cents" }] })).toString(
            "base64",
          ),
        },
      },
    ],
  };
  const derived = deriveCheckedSellersCensus(probe).priceShapes;
  assert.equal(derived.measured, 2);
  assert.equal(derived.compared, 1, "the unreadable row is not counted as compared");
  assert.equal(derived.matched, 1);
  assert.deepEqual(derived.unknown.map((row) => row.host), ["unknown.example"]);
  assert.equal(derived.shapes.unknown, 1);
});

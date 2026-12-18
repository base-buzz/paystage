/**
 * #810: the validity rule, the provenance line and the income-per-transfer ceiling.
 *
 * The fixtures are small and deliberate; the committed assertions read the real capture, so a rule that passes on
 * a toy but not on `api.cleave.fi` is red. The negative case is the defect the row was filed for: an example
 * challenge with a **non-zero** address must still leave the total, which proves the rule is a declaration rule
 * and not a second name for the zero-address check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CEILING_QUANTILE,
  classifyResource,
  declarationReasons,
  deriveIncomeValidity,
  nearestRank,
} from "./lib/income-validity.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const readText = (path) => readFileSync(join(ROOT, path), "utf8");

const EXAMPLE_BODY = JSON.stringify({
  x402Version: 2,
  error: "This is an example offer and can't be paid",
  accepts: [{ scheme: "exact", payTo: "0x1111111111111111111111111111111111111111", extra: { exampleNote: "example offer" } }],
});
const ZERO = "0x0000000000000000000000000000000000000000";
const PAYEE = "0x1111111111111111111111111111111111111111";

const provider = (host, income7dUsd, transfers7d) => ({ host, income7dUsd, transfers7d });
const sweep = (host, payTo) => ({ host, payTo, payToAll: [payTo] });

test("(a) an example challenge is excluded from the total even when its payTo is a real address", () => {
  const validity = deriveIncomeValidity({
    providers: [provider("example.test", 1000, 10), provider("seller.test", 10, 10)],
    declarations: { entries: [{ host: "example.test", body: EXAMPLE_BODY }] },
    sweepRows: [sweep("example.test", PAYEE), sweep("seller.test", PAYEE)],
  });
  assert.equal(validity.excludedCount, 1);
  assert.equal(validity.declarationCount, 1);
  assert.equal(validity.zeroPayToCount, 0, "the fixture's example address is not zero — the declaration alone must exclude it");
  assert.equal(validity.excluded[0].host, "example.test");
  assert.ok(validity.excluded[0].reasons.includes("declares_example"));
  assert.equal(validity.countedUsd, 10);
  assert.equal(validity.naiveUsd, 1010);
  assert.match(validity.provenance, /1 example\/template or zero-payTo entry excluded/);
});

test("(a2) the zero address is excluded with no declaration at all", () => {
  const validity = deriveIncomeValidity({
    providers: [provider("zero.test", 50, 5), provider("seller.test", 10, 10)],
    declarations: { entries: [] },
    sweepRows: [sweep("zero.test", ZERO), sweep("seller.test", PAYEE)],
  });
  assert.equal(validity.excludedCount, 1);
  assert.deepEqual(validity.excluded[0].reasons, ["zero_payTo"]);
  assert.equal(validity.countedUsd, 10);
  assert.equal(validity.declarationCount, 0);
});

test("(b) the total equals the sum of the payable entries, not naive minus a guessed figure", () => {
  const providers = [provider("a.test", 12.34, 2), provider("b.test", 0.66, 1), provider("ex.test", 999, 3), provider("zero.test", 4, 1)];
  const validity = deriveIncomeValidity({
    providers,
    declarations: { entries: [{ host: "ex.test", body: EXAMPLE_BODY }] },
    sweepRows: [sweep("ex.test", PAYEE), sweep("zero.test", ZERO), sweep("a.test", PAYEE), sweep("b.test", PAYEE)],
  });
  const payableSum = providers.filter((row) => row.host !== "ex.test" && row.host !== "zero.test").reduce((sum, row) => sum + row.income7dUsd, 0);
  assert.equal(validity.countedUsd, Math.round(payableSum * 100) / 100);
  assert.equal(validity.countedUsd, 13);
  assert.equal(Math.round(validity.countedUsd + validity.excludedUsd), Math.round(validity.naiveUsd));
});

test("a bazaar output.example is a response sample, not a declaration", () => {
  const body = JSON.stringify({
    accepts: [{ scheme: "exact", payTo: PAYEE, extra: { output: { example: { state: "pending" } } } }],
  });
  assert.deepEqual(declarationReasons(body), []);
  assert.deepEqual(classifyResource({ payTo: PAYEE, payToAll: [PAYEE], declaration: body }), []);
});

test("(c) the provenance sentence is rendered where the income is published", () => {
  const panel = readText("apps/console/src/components/MarketObservatoryPanel.tsx");
  const index = readText("apps/console/src/app/price-index/page.tsx");
  assert.match(panel, /data-income-provenance/, "the observatory panel must render the provenance line");
  assert.match(panel, /income\.provenance/, "the observatory panel must read the artefact's provenance, not a typed string");
  assert.match(index, /data-income-provenance/, "the price-index series publishes income and must render the provenance line");
  assert.match(index, /incomeProvenance/, "the price-index page must read the provenance from the committed artefact");
  const generated = read("apps/console/src/lib/market-observatory.generated.json");
  assert.match(generated.income7dUsd.provenance, /Income from payable 402 challenges only/);
  assert.match(generated.income7dUsd.provenance, /3 example\/template or zero-payTo entries excluded/);
  assert.match(generated.income7dUsd.provenance, /39 hosts above the \$5\.01/);
});

test("(d) a host above the data-derived ceiling is flagged and kept visible", () => {
  // 100 ordinary hosts at $1/transfer and one at $1,000/transfer: p99 is $1, so the outlier is flagged.
  const providers = Array.from({ length: 100 }, (_, index) => provider(`ordinary-${index}.test`, 10, 10));
  providers.push(provider("misattributed.test", 1000, 1));
  const validity = deriveIncomeValidity({
    providers,
    declarations: { entries: [] },
    sweepRows: providers.map((row) => sweep(row.host, PAYEE)),
  });
  assert.equal(validity.ceiling.quantile, CEILING_QUANTILE);
  assert.equal(validity.ceiling.valueUsd, 1);
  assert.equal(validity.flaggedCount, 1);
  assert.equal(validity.flagged[0].host, "misattributed.test");
  assert.equal(validity.flagged[0].perTransferUsd, 1000);
  assert.ok(validity.flagged[0].multipleOfCeiling > 1);
  assert.match(validity.provenance, /1 host above the \$1\.00 99th-percentile/);
});

test("(d2) the committed ceiling is the 99th percentile re-derived from the committed capture, and the flag is published", () => {
  const generated = read("apps/console/src/lib/market-observatory.generated.json");
  const providers = read("apps/console/src/lib/market-observatory.providers.json");
  const excluded = new Set(generated.income7dUsd.validity.excluded.map((row) => row.host));
  const ratios = providers.rows
    .filter((row) => !excluded.has(row.host) && row.transfers7d > 0 && row.income7dUsd > 0)
    .map((row) => row.income7dUsd / row.transfers7d)
    .sort((a, b) => a - b);
  const expected = Math.round(nearestRank(ratios, 0.99) * 100) / 100;
  assert.equal(generated.income7dUsd.validity.ceiling.valueUsd, expected);
  assert.equal(generated.income7dUsd.validity.ceiling.population, ratios.length);
  assert.ok(generated.income7dUsd.validity.flaggedCount > 0, "the real capture must flag at least one host, or the ceiling is not screening");
  for (const row of generated.income7dUsd.validity.flagged) {
    assert.ok(row.perTransferUsd > generated.income7dUsd.validity.ceiling.valueUsd, `${row.host} is listed but not above the ceiling`);
  }
  assert.equal(generated.income7dUsd.validity.flagged.find((row) => row.host === "api.gondola-ai.com")?.perTransferUsd, 617.79);
});

test("the committed cleave example is named with both facts and leaves the total", () => {
  const generated = read("apps/console/src/lib/market-observatory.generated.json");
  const cleave = generated.income7dUsd.validity.excluded.find((row) => row.host === "api.cleave.fi");
  assert.ok(cleave, "api.cleave.fi must be named in the excluded rows");
  assert.ok(cleave.reasons.includes("declares_example"));
  assert.ok(cleave.reasons.includes("declares_unpayable"));
  assert.ok(cleave.reasons.includes("zero_payTo"));
  assert.equal(generated.income7dUsd.countedUsd, 586811);
  assert.equal(generated.income7dUsd.naiveUsd, 1230960325);
  assert.equal(generated.income7dUsd.excludedUsd, 1230373514);
  assert.equal(generated.income7dUsd.validity.excludedCount, 3);
  assert.equal(Math.round(generated.income7dUsd.countedUsd + generated.income7dUsd.excludedUsd), generated.income7dUsd.naiveUsd);
});

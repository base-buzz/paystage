import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MARKET_POPULATION_ARTIFACT,
  MARKET_POPULATION_CONSOLE_MIRROR,
  MARKET_POPULATION_FIXTURE,
  MARKET_POPULATION_SWEEP,
  deriveMarketPopulation,
  evaluateShareFixture,
  findMarketShareProblems,
  populationProblems,
  sameJson,
} from "../bin/lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));

const sweep = readJson(MARKET_POPULATION_SWEEP);
const artifact = readJson(MARKET_POPULATION_ARTIFACT);
const mirror = readJson(MARKET_POPULATION_CONSOLE_MIRROR);
const expected = deriveMarketPopulation(sweep, { sweepPath: MARKET_POPULATION_SWEEP });

test("#1136 derives the three denominators and excludes the two zero addresses", () => {
  assert.equal(expected.probed, 5113);
  assert.equal(expected.answered402, 4250);
  assert.equal(expected.withPayee, 4122);
  assert.equal(expected.realPayee, 4120);
  assert.equal(expected.never402, 863);
  assert.equal(expected.null402, 128);
  assert.deepEqual(expected.zeroAddresses, ["api.cleave.fi", "witan.markets"]);
  assert.deepEqual(populationProblems(artifact, expected), []);
  assert.ok(sameJson(artifact, expected), "committed artifact re-derives from the sweep index");
  assert.ok(sameJson(mirror, artifact), "console mirror is byte-JSON-equal to docs/state/market-population.json");
});

test("#1136 fixture proves a 5,113-denominator seller share fails while a 4,120 share passes", () => {
  const fixture = readJson(MARKET_POPULATION_FIXTURE);
  const results = evaluateShareFixture(fixture, artifact);
  for (const result of results) assert.equal(result.actual, result.expect, result.name);
  const bad = results.find((r) => /5113/i.test(r.name));
  const good = results.find((r) => /4120/i.test(r.name));
  assert.equal(bad?.actual, "fail");
  assert.equal(good?.actual, "pass");
});

test("#1136 refuses a share without its own denominator, value, or window", () => {
  const bad = findMarketShareProblems(
    '<span data-market-share data-denominator-kind="probed" data-denominator-value="5113" data-window="2026-12-06 host sweep">80.6% of x402 sellers over 5,113 probed hosts</span>',
    artifact,
  );
  assert.ok(bad.length > 0);
  const noDenominator = findMarketShareProblems(
    '<span data-market-share data-window="2026-12-06 host sweep">42.0% of sellers</span>',
    artifact,
  );
  assert.ok(noDenominator.length > 0);
  const noWindow = findMarketShareProblems(
    '<span data-market-share data-denominator-kind="answered402" data-denominator-value="4250">83.1% of answered 402 hosts</span>',
    artifact,
  );
  assert.ok(noWindow.length > 0);
  const good = findMarketShareProblems(
    '<span data-market-share data-denominator-kind="realPayee" data-denominator-value="4120" data-window="2026-12-06 host sweep">100.0% of payable sellers (of 4,120 real payees, 2026-12-06 host sweep)</span>',
    artifact,
  );
  assert.deepEqual(good, []);
});

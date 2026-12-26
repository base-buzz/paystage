import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  VERDICTS,
  acceptsByNetwork,
  compareHostPrice,
  deriveCensusPrice,
  normaliseAccepts,
} from "./lib/census-price-accept.mjs";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/census-price-accept.json", import.meta.url), "utf8"));
const row = (host) => FIXTURE.rows.find((entry) => entry.host === host);

/** #1705: the accept is the quote; the page figure is advertised, and a difference is never smoothed. */
test("a page price that equals an accept agrees, and the accept is still the quote", () => {
  const compared = compareHostPrice(row("agrees.test"));
  assert.equal(compared.verdict, VERDICTS.AGREES);
  assert.equal(compared.advertisedUsd, 0.01);
  assert.equal(compared.quoteUsd, 0.01);
  assert.equal(compared.quoteNetwork, "eip155:8453");
  assert.match(compared.advertisedLabel, /advertised/);
  assert.match(compared.quoteLabel, /402 accept/);
});

test("a page price higher than every accept is labelled page-higher, with the accept as the quote", () => {
  const compared = compareHostPrice(row("page-higher.test"));
  assert.equal(compared.verdict, VERDICTS.PAGE_HIGHER);
  assert.equal(compared.advertisedUsd, 500);
  assert.equal(compared.quoteUsd, 0.001, "the quote is the cheapest accept, never the page figure");
  assert.ok(compared.differenceUsd > 0);
});

test("a zero page price is page-lower against a real accept, never an agreement", () => {
  const compared = compareHostPrice(row("page-lower.test"));
  assert.equal(compared.verdict, VERDICTS.PAGE_LOWER);
  assert.equal(compared.advertisedUsd, 0);
  assert.equal(compared.quoteUsd, 0.005);
});

test("per-network prices are kept separately, and one host can quote more than one price", () => {
  const compared = compareHostPrice(row("network-varying.test"));
  assert.equal(compared.networkVarying, true);
  assert.equal(compared.networkCount, 3);
  assert.deepEqual(
    compared.acceptsByNetwork.map((entry) => [entry.network, entry.minUsd]),
    [
      ["eip155:8453", 0.001],
      ["eip155:137", 0.002],
      ["solana:mainnet", 0.003],
    ],
  );
});

test("a row with no accepts or no page figure is not comparable, and is never filled with a zero", () => {
  assert.equal(compareHostPrice(row("no-accepts.test")), null);
  assert.equal(compareHostPrice(row("no-page.test")), null);
  assert.equal(compareHostPrice({ host: "x", pagePrice: 0.01, accepts: [{ network: "eip155:8453" }] }), null, "an accept with no amount is not a price");
});

test("an accept amount is read as six-decimal micro-USD, and its asset and network travel with it", () => {
  const accepts = normaliseAccepts(row("network-varying.test"));
  assert.equal(accepts[0].amountUsd, 0.001);
  assert.equal(accepts[0].amountAtomic, "1000");
  assert.equal(accepts[0].asset, "USDC");
  const networks = acceptsByNetwork(accepts);
  assert.equal(networks[0].acceptCount, 1);
});

test("the derived record closes its population and lists every differing host", () => {
  const record = deriveCensusPrice(FIXTURE);
  assert.equal(record.population.hostsWithBoth, 4);
  assert.equal(record.population.agrees, 1);
  assert.equal(record.population.differs, 3);
  assert.equal(record.population.pageHigher, 1);
  assert.equal(record.population.pageLower, 1);
  assert.equal(record.population.pageBetween, 1);
  assert.equal(record.population.pageZero, 1);
  assert.equal(record.population.networkVarying, 1);
  assert.equal(record.hosts.length, 3);
  assert.equal(record.hosts[0].host, "page-higher.test", "sorted by how far the page is above the quote");
  assert.equal(record.networkVarying.length, 1);
  assert.equal(record.networkVarying[0].host, "network-varying.test");
  assert.equal(record.hosts.find((entry) => entry.host === "network-varying.test").verdict, VERDICTS.PAGE_BETWEEN);
});

test("the record refuses a sweep with no rows[] and a population that does not close", () => {
  assert.throws(() => deriveCensusPrice({ rows: null }), /no rows/);
  const record = deriveCensusPrice(FIXTURE);
  assert.equal(record.population.agrees + record.population.differs, record.population.hostsWithBoth);
});

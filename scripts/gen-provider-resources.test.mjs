/**
 * #774: the provider record's arithmetic and its refusals.
 *
 * The defect the row was filed for is a price with no resource: `endpoints: 8`, `cheapestUsd: "0.001"`,
 * and a root URL that answers a homepage. These tests assert the properties that make the replacement
 * trustworthy — every record has a path on the provider's own host, the price is re-derived from micro-USD,
 * and the published distribution is computed from the rows rather than passed in. The negative cases are
 * the ones that would publish a price belonging to nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveProviderResources, percentile, usdFromMicro } from "./lib/provider-resources.mjs";

const source = (providers) => ({
  source: { name: "x402 Observatory", listUrl: "https://logicnodes.io/v1/observatory/providers", detailUrl: "https://logicnodes.io/v1/observatory/providers/<host>", capturedOn: "2026-12-01", detailReadOn: "2026-12-04" },
  providers,
});

const provider = (host, endpoints, extra = {}) => ({ host, name: host, endpointCount: endpoints.length, endpoints, ...extra });

const listing = (host, transfers7d) => ({ host, name: host, settled: true, transfers7d, income7dUsd: transfers7d / 10 });

test("a record keeps the path, its method and the endpoint's own quoted price", () => {
  const record = deriveProviderResources(
    source([provider("api.example.test", [
      { url: "https://api.example.test/v1/expensive", method: "POST", priceMicroUsd: 5000, networks: ["eip155:8453"] },
      { url: "https://api.example.test/v1/cheap", method: "GET", priceMicroUsd: 1000, networks: ["eip155:8453"] },
    ])]),
  );
  assert.equal(record.providers.length, 1);
  const row = record.providers[0];
  assert.equal(row.host, "api.example.test");
  assert.equal(row.path, "/v1/cheap");
  assert.equal(row.url, "https://api.example.test/v1/cheap");
  assert.equal(row.method, "GET");
  assert.equal(row.priceMicroUsd, 1000);
  assert.equal(row.priceUsd, 0.001);
  assert.equal(row.priceUsdText, "$0.001");
  assert.equal(row.tiedPathCount, 1);
});

test("ties at the cheapest price are all kept, and the count is stated", () => {
  const record = deriveProviderResources(
    source([provider("tie.example.test", [
      { url: "https://tie.example.test/a", method: "GET", priceMicroUsd: 2000, networks: [] },
      { url: "https://tie.example.test/b", method: "POST", priceMicroUsd: 2000, networks: [] },
      { url: "https://tie.example.test/c", method: "GET", priceMicroUsd: 9000, networks: [] },
    ])]),
  );
  assert.equal(record.providers[0].tiedPathCount, 2);
  assert.equal(record.providers[0].priceUsd, 0.002);
});

test("a price on another origin is not recorded as this provider's path", () => {
  const record = deriveProviderResources(
    source([
      provider("api.a.test", [{ url: "https://api.b.test/x", method: "GET", priceMicroUsd: 1000, networks: [] }]),
    ]),
  );
  assert.equal(record.providers.length, 0);
  assert.equal(record.unresolved.length, 1);
  assert.match(record.unresolved[0].reason, /belongs to api\.b\.test/);
});

test("no priced endpoint means unresolved with a reason, never a zero-price row", () => {
  const record = deriveProviderResources(
    source([
      provider("empty.example.test", []),
      { host: "gone.example.test", error: "404 not found", endpoints: [], pricesMicroUsd: [] },
      provider("zero.example.test", [{ url: "https://zero.example.test/x", method: "GET", priceMicroUsd: 0, networks: [] }]),
    ]),
  );
  assert.equal(record.providers.length, 0);
  assert.equal(record.unresolved.length, 3);
  for (const row of record.unresolved) assert.ok(row.reason.length > 0);
});

test("the distribution re-derives from the rows and names its method", () => {
  const providers = [
    provider("a.test", [{ url: "https://a.test/1", method: "GET", priceMicroUsd: 1000, networks: [] }]),
    provider("b.test", [{ url: "https://b.test/1", method: "GET", priceMicroUsd: 1000, networks: [] }]),
    provider("c.test", [{ url: "https://c.test/1", method: "GET", priceMicroUsd: 5000, networks: [] }]),
    provider("d.test", [{ url: "https://d.test/1", method: "GET", priceMicroUsd: 20000, networks: [] }]),
  ];
  const record = deriveProviderResources(source(providers));
  assert.equal(record.distribution.pricedSellers, 4);
  assert.equal(record.distribution.p50Usd, 0.001);
  assert.equal(record.distribution.p90Usd, 0.02);
  assert.equal(record.distribution.underCent, 3);
  assert.equal(record.distribution.underCentShare, 0.75);
  assert.match(record.distribution.method, /nearest-rank/);
  assert.equal(record.population.providersInSource, 4);
  assert.equal(record.population.withPricedPath, 4);
});

test("percentile is nearest-rank, so it returns a quoted price and never an interpolation", () => {
  const prices = [0.001, 0.001, 0.001, 0.002, 0.005, 0.008, 0.02, 0.05];
  assert.equal(percentile(prices, 0.5), 0.002);
  assert.equal(percentile(prices, 0.9), 0.05);
  assert.equal(percentile([], 0.5), null);
  assert.throws(() => percentile(prices, 1.5));
});

test("marketplace fields come from the committed listings and missing stays null, not zero", () => {
  const record = deriveProviderResources(
    source([
      provider("settled.example.test", [{ url: "https://settled.example.test/x", method: "GET", priceMicroUsd: 1000, networks: [] }]),
      provider("atlas.example.test", [{ url: "https://atlas.example.test/x", method: "GET", priceMicroUsd: 1000, networks: [] }]),
    ]),
    [listing("settled.example.test", 1234)],
  );
  const settled = record.providers.find((p) => p.host === "settled.example.test");
  const atlas = record.providers.find((p) => p.host === "atlas.example.test");
  assert.equal(settled.transfers7d, 1234);
  assert.equal(atlas.transfers7d, null);
  assert.equal(usdFromMicro(2500), 0.0025);
});

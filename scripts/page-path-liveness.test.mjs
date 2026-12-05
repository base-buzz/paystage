/**
 * #791 — the three-state path-liveness rules, offline.
 *
 * The network probe is deliberately not exercised here: a test that needs another party's host is a
 * test that fails for reasons unrelated to the change. Every fixture below is a stored status pair.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PAGE_PRICE_STATES,
  auditPagePriceIndex,
  classifyProbe,
  derivePagePriceIndex,
  isLivePrice,
  stateLabel,
  unprobedPagePrices,
} from "./lib/page-path-liveness.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(readFileSync(join(ROOT, "fixtures/r133-page-sample.json"), "utf8"));
const committed = JSON.parse(readFileSync(join(ROOT, "../apps/console/src/lib/page-path-liveness.generated.json"), "utf8"));

const probe = (pathStatus, rootStatus = null) => ({
  pathStatus,
  pathError: pathStatus === null ? "getaddrinfo ENOTFOUND" : null,
  rootStatus,
  rootError: rootStatus === null && pathStatus === null ? "getaddrinfo ENOTFOUND" : null,
  readOn: "2026-12-05",
});

const row = (host, pathStatus, rootStatus = null) => ({
  host,
  page: `https://logicnodes.io/observatory/p/${host}`,
  method: "GET",
  url: `https://${host}/v1/thing`,
  pagePath: "/v1/thing",
  pagePriceUsd: 0.01,
  pagePriceText: "$0.01",
  probe: probe(pathStatus, rootStatus),
});

test("a path that answers is live, whatever the status", () => {
  for (const status of [200, 402, 400, 403, 503]) {
    assert.equal(classifyProbe(probe(status)), "live", `HTTP ${status} should be live`);
  }
  /** #777: the internal state is `live`; the published label is the measurement. */
  assert.equal(stateLabel("live"), "answered");
});

test("a 404 on a live host is a stale path, not a dead host", () => {
  assert.equal(classifyProbe(probe(404, 200)), "stale-path");
  assert.equal(stateLabel("stale-path"), "stale path");
});

test("a 404 on a host whose root also 404s is a dead host", () => {
  assert.equal(classifyProbe(probe(404, 404)), "dead-host");
  assert.equal(stateLabel("dead-host"), "dead host");
});

test("no response at all is a dead host", () => {
  assert.equal(classifyProbe(probe(null)), "dead-host");
});

/**
 * #788/R131: the probe's outcome is part of the evidence. A 200 with 0 bytes, or a timeout, is a
 * failed fetch — classifying it `live` would publish a price on the strength of a starved request.
 */
test("#788: a 200 that delivered 0 bytes is a failed probe, not a live price", () => {
  const empty = { ...probe(200), pathOutcome: "fetch_failure", pathBytes: 0, pathAttempts: 3 };
  assert.equal(classifyProbe(empty), "dead-host");
  const fixture = { sampledOn: "2026-12-05", source: { name: "fixture" }, rows: [{ ...row("empty.example", 200), probe: empty }] };
  const index = derivePagePriceIndex(fixture);
  assert.deepEqual(index.population, { sampled: 1, live: 0, stalePath: 0, deadHost: 1 });
  assert.equal(index.withheld.deadHost[0].reason, "HTTP 200 with 0 bytes produced no readable body");
});

test("#788: a timeout is never live, and the guard refuses a live label over it", () => {
  const timedOut = { ...probe(null), pathOutcome: "timeout", pathAttempts: 3 };
  assert.equal(classifyProbe(timedOut), "dead-host");
  assert.match(
    derivePagePriceIndex({ sampledOn: "2026-12-05", source: { name: "fixture" }, rows: [{ ...row("slow.example", null), probe: timedOut }] })
      .withheld.deadHost[0].reason,
    /deadline after 3 attempt\(s\)/,
  );
  const bad = { prices: [{ host: "slow.example", priceText: "$0.01", state: "live", probe: { ...probe(402), pathOutcome: "timeout" } }] };
  assert.equal(unprobedPagePrices(bad).length, 1);
});

test("a page price with no probe is an error, never silently live or invalid", () => {
  assert.throws(() => classifyProbe(undefined), /no probe/);
});

test("exactly three states exist", () => {
  assert.deepEqual(PAGE_PRICE_STATES, ["live", "stale-path", "dead-host"]);
});

test("the pricing output contains live rows only and counts both withheld causes", () => {
  const fixture = {
    sampledOn: "2026-12-05",
    source: { name: "fixture" },
    rows: [row("live.example", 402), row("stale.example", 404, 200), row("dead.example", 404, 404), row("dns.example", null)],
  };
  const index = derivePagePriceIndex(fixture);
  assert.deepEqual(index.population, { sampled: 4, live: 1, stalePath: 1, deadHost: 2 });
  assert.deepEqual(index.prices.map((p) => p.host), ["live.example"]);
  assert.deepEqual(index.withheld.stalePath.map((p) => p.host), ["stale.example"]);
  assert.deepEqual(index.withheld.deadHost.map((p) => p.host), ["dead.example", "dns.example"]);
  assert.equal(index.prices.every(isLivePrice), true);
});

test("the guard refuses a non-live price emitted as page-derived", () => {
  const bad = {
    prices: [
      { host: "live.example", priceText: "$0.01", state: "live", probe: probe(402) },
      { host: "stale.example", priceText: "$0.01", state: "stale-path", probe: probe(404, 200) },
    ],
  };
  const problems = unprobedPagePrices(bad);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /stale\.example/);
  assert.match(problems[0], /without a live path probe/);
});

test("the guard lets a genuinely live price through", () => {
  assert.deepEqual(
    unprobedPagePrices({ prices: [{ host: "live.example", priceText: "$0.01", state: "live", probe: probe(402) }] }),
    [],
  );
});

test("the guard catches a live label whose probe still 404s", () => {
  const bad = { prices: [{ host: "liar.example", priceText: "$0.01", state: "live", probe: probe(404, 200) }] };
  assert.equal(unprobedPagePrices(bad).length, 1);
});

test("an edited committed record is out of step with its probe bytes", () => {
  const tampered = structuredClone(committed);
  tampered.prices.push(tampered.withheld.stalePath[0]);
  const { problems } = auditPagePriceIndex(sample, tampered);
  assert.ok(problems.some((problem) => /emits .* without a live path probe/.test(problem)), problems.join("\n"));
});

test("the committed R133 sample classifies 72 live, 4 stale and 4 dead", () => {
  const index = derivePagePriceIndex(sample);
  assert.deepEqual(index.population, { sampled: 80, live: 72, stalePath: 4, deadHost: 4 });
  assert.deepEqual(
    index.withheld.stalePath.map((p) => p.host).sort(),
    [
      "dbip.kopachelli.workers.dev",
      "intact.kopachelli.workers.dev",
      "nhl-games.kopachelli.workers.dev",
      "x402-taskmgmt-poc.theliminalguy.workers.dev",
    ],
  );
  assert.deepEqual(
    index.withheld.deadHost.map((p) => p.host).sort(),
    [
      "encoding.openverbs.com",
      "genadd.riftwood.workers.dev",
      "infinite-flux2.bot.stream",
      "x402-api-production-266e.up.railway.app",
    ],
  );
});

test("the named operator carries its page/challenge disagreement rather than an average", () => {
  const operator = derivePagePriceIndex(sample).operators.find((candidate) => candidate.publisher === "kopachelli.workers.dev");
  assert.ok(operator, "kopachelli must be named");
  assert.equal(operator.stalePathCount, 3);
  assert.equal(operator.pageChallengeDisagreement.pageUsd, 0.001);
  assert.equal(operator.pageChallengeDisagreement.challengeUsd, 0.005);
  assert.notEqual(operator.pageChallengeDisagreement.pageUsd, operator.pageChallengeDisagreement.challengeUsd);
});

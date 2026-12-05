/**
 * #778 / R127 — the path list from the page URL, the 402 at a listed path, and liveness by that path.
 *
 * No network: every case below is stored HTML, a stored status pair, or the committed capture. The point of
 * the negative cases is the rule the row was filed for — a count is not a path list, a page price is not a
 * 402, and a root answering is not a path answering.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  amountsFromChallenge,
  auditProviderPaths,
  challengeVerdict,
  classifyPathProbe,
  deriveChallengeState,
  deriveProviderPaths,
  formatMicroUsd,
  observedMicroUsd,
  pagePriceOf,
  parseEndpointPage,
} from "./lib/provider-paths.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(readFileSync(join(HERE, "fixtures/r127-provider-paths.json"), "utf8"));
const committed = JSON.parse(readFileSync(join(HERE, "../apps/console/src/lib/provider-paths.generated.json"), "utf8"));

const html = `<!doctype html><h2>Paid endpoints</h2><div class="tbl"><table>
<tr><th>Method</th><th>Endpoint</th><th>Price</th><th>Networks</th></tr>
<tr><td>GET</td><td><a href="https://api.example.test/tenders">api.example.test/tenders</a></td><td>$0.05</td><td>Base</td></tr>
<tr><td>POST</td><td><a href="https://api.example.test/v2/run?a=1&amp;b=2">run</a></td><td>$0.10</td><td>Base</td></tr>
</table></div><h2>Latest checks</h2>`;

const probe = (pathStatus, rootStatus = null) => ({ pathStatus, pathError: null, rootStatus, rootError: null, readOn: "2026-12-05" });
const challenge = (status, amountsMicroUsd = []) => ({ status, amountsMicroUsd, source: "body" });
const path = (overrides = {}) => ({
  method: "GET",
  url: "https://a.test/v1/thing",
  path: "/v1/thing",
  pagePriceUsd: 0.01,
  pagePriceText: "$0.01",
  networks: "Base",
  probe: probe(402),
  challenge: challenge(402, [10000]),
  ...overrides,
});
const provider = (overrides = {}) => ({
  host: "a.test",
  name: "A",
  page: "https://logicnodes.io/observatory/p/a.test",
  pageStatus: 200,
  pageError: null,
  stored: { endpointCount: 1, cheapestUsdMicroUsd: 10000 },
  paths: [path()],
  ...overrides,
});
const fixture = (providers) => ({ id: "r127", sampledOn: "2026-12-05", source: { name: "x402 Observatory", pageUrl: "https://logicnodes.io/observatory/p/<host>" }, providers });

test("the page table yields a path list with the method, URL and page price", () => {
  const parsed = parseEndpointPage(html);
  assert.equal(parsed.found, true);
  assert.equal(parsed.paths.length, 2);
  assert.deepEqual(parsed.paths[0], {
    method: "GET",
    url: "https://api.example.test/tenders",
    path: "/tenders",
    pagePriceUsd: 0.05,
    pagePriceText: "$0.05",
    networks: "Base",
  });
  assert.equal(parsed.paths[1].url, "https://api.example.test/v2/run?a=1&b=2");
  assert.equal(parsed.paths[1].method, "POST");
});

test("a page with no Paid endpoints section is not a page with zero paths", () => {
  assert.deepEqual(parseEndpointPage("<html><h2>Latest checks</h2></html>"), { found: false, paths: [] });
  assert.deepEqual(parseEndpointPage("<h2>Paid endpoints</h2><table></table>"), { found: true, paths: [] });
});

test("only absolute https links are paths", () => {
  const parsed = parseEndpointPage('<h2>Paid endpoints</h2><table><tr><td>GET</td><td><a href="/relative">x</a></td><td>$1</td></tr></table>');
  assert.deepEqual(parsed.paths, []);
});

test("the page price is parsed as a number, never a guessed zero", () => {
  assert.equal(pagePriceOf("$0.05"), 0.05);
  assert.equal(pagePriceOf("$1,234.50"), 1234.5);
  assert.equal(pagePriceOf("free"), null);
  assert.equal(pagePriceOf(""), null);
});

test("a path that answers is live; the root is only consulted to split a 404", () => {
  for (const status of [200, 402, 400, 503]) assert.equal(classifyPathProbe(probe(status)), "live");
  assert.equal(classifyPathProbe(probe(404, 200)), "stale-path");
  assert.equal(classifyPathProbe(probe(404, 404)), "dead-host");
  assert.equal(classifyPathProbe(probe(null)), "dead-host");
  assert.throws(() => classifyPathProbe(undefined), /no probe/);
});

test("the 402 amount is read from accepts, maxAmountRequired, and never invented", () => {
  assert.deepEqual(amountsFromChallenge({ accepts: [{ amount: 1000 }, { amount: "2000" }] }), [1000, 2000]);
  assert.deepEqual(amountsFromChallenge({ maxAmountRequired: 500 }), [500]);
  assert.deepEqual(amountsFromChallenge({ accepts: [] }), []);
  assert.deepEqual(amountsFromChallenge(null), []);
  assert.equal(observedMicroUsd({ amountsMicroUsd: [3000, 1000] }), 1000);
  assert.equal(observedMicroUsd({ amountsMicroUsd: [] }), null);
});

test("a challenge matches only the exact stored amount", () => {
  assert.equal(challengeVerdict(challenge(402, [1000]), 1000).verdict, "matched");
  assert.equal(challengeVerdict(challenge(402, [5000]), 1000).verdict, "mismatch");
  assert.equal(challengeVerdict(challenge(200), 1000).verdict, "no-challenge");
  assert.equal(challengeVerdict(challenge(402, []), 1000).verdict, "no-amount");
  assert.equal(challengeVerdict(null, 1000).verdict, "error");
});

test("the record keeps the full path list and the old count beside it", () => {
  const index = deriveProviderPaths(
    fixture([provider({ stored: { endpointCount: 2, cheapestUsdMicroUsd: 10000 }, paths: [path(), path({ url: "https://a.test/v1/two", path: "/v1/two", challenge: challenge(402, [50000]), pagePriceUsd: 0.05 })] })]),
  );
  const row = index.providers[0];
  assert.equal(row.pathCount, 2);
  assert.equal(row.endpointCount, 2);
  assert.equal(row.countAgreesWithList, true);
  assert.deepEqual(row.paths.map((p) => p.path), ["/v1/thing", "/v1/two"]);
});

test("the answer state is a listed path answering, not the root and not a stale path", () => {
  const dead = deriveProviderPaths(fixture([provider({ paths: [path({ probe: probe(404, 200), challenge: challenge(404) })] })]));
  assert.equal(dead.providers[0].paths[0].state, "stale-path");
  assert.equal(dead.providers[0].answerState, "not-answered", "a root 200 with a 404 path is not an answer");

  const nothing = deriveProviderPaths(fixture([provider({ paths: [path({ probe: probe(null), challenge: null })] })]));
  assert.equal(nothing.providers[0].answerState, "not-answered");

  const live = deriveProviderPaths(fixture([provider()]));
  assert.equal(live.providers[0].answerState, "answered");
  assert.equal(live.providers[0].answeredOn, "2026-12-05");
});

test("every derived record carries its first path and the page read date (#777)", () => {
  const index = deriveProviderPaths(fixture([provider()]));
  const row = index.providers[0];
  assert.equal(row.path, "/v1/thing");
  assert.equal(row.pathUrl, "https://a.test/v1/thing");
  assert.equal(row.pathReadOn, "2026-12-05");
  const noPage = deriveProviderPaths(fixture([provider({ paths: [], pageStatus: 404 })]));
  assert.equal(noPage.providers[0].path, null);
  assert.equal(noPage.providers[0].answerState, "unchecked");
});

test("the stored cheapest price is compared with the cheapest 402 actually observed", () => {
  const index = deriveProviderPaths(
    fixture([
      provider({ stored: { endpointCount: 1, cheapestUsdMicroUsd: 10000 }, paths: [path({ challenge: challenge(402, [50000]), pagePriceUsd: 0.01 })] }),
      provider({ host: "b.test", page: "https://logicnodes.io/observatory/p/b.test", stored: { endpointCount: 1, cheapestUsdMicroUsd: 10000 }, paths: [path({ url: "https://b.test/v1/x", challenge: challenge(402, [10000]) })] }),
    ]),
  );
  assert.equal(index.providers[0].storedCheapestVerdict, "mismatch");
  assert.equal(index.providers[0].storedCheapestObservedMicroUsd, 50000);
  assert.equal(index.providers[1].storedCheapestVerdict, "matched");
  assert.equal(index.population.storedCheapestMatched, 1);
  assert.equal(index.population.storedCheapestMismatched, 1);
});

test("page and challenge disagreement is counted separately from the stored price", () => {
  const index = deriveProviderPaths(
    fixture([provider({ paths: [path({ pagePriceUsd: 0.01, challenge: challenge(402, [5000]) })] })]),
  );
  assert.equal(index.providers[0].pageVerdicts.mismatched, 1);
  assert.equal(index.providers[0].storedCheapestVerdict, "mismatch");
});

test("a failed page is recorded as a failure, never as an invented path", () => {
  const index = deriveProviderPaths(
    fixture([provider({ host: "gone.test", page: "https://logicnodes.io/observatory/p/gone.test", pageStatus: 404, pageError: "HTTP 404", paths: [] })]),
  );
  assert.equal(index.providers[0].pathCount, 0);
  assert.equal(index.providers[0].answerState, "unchecked");
  assert.equal(index.population.pagesResolved, 0);
  assert.deepEqual(auditProviderPaths(index), []);
});

test("the guard refuses an answered claim without an answering listed path", () => {
  const index = deriveProviderPaths(fixture([provider({ paths: [path({ probe: probe(404, 200) })] })]));
  const tampered = structuredClone(index);
  tampered.providers[0].answerState = "answered";
  assert.ok(auditProviderPaths(tampered).some((problem) => /answerState/.test(problem)));
});

test("the guard refuses a record with no path or no read date (#777)", () => {
  const index = deriveProviderPaths(fixture([provider()]));
  const noPath = structuredClone(index);
  noPath.providers[0].path = null;
  assert.ok(auditProviderPaths(noPath).some((problem) => /no resource path/.test(problem)));

  const noDate = structuredClone(index);
  noDate.providers[0].pathReadOn = null;
  assert.ok(auditProviderPaths(noDate).some((problem) => /no date for the page URL read/.test(problem)));
});

test("the guard refuses an edited path list or an unkept count", () => {
  const index = deriveProviderPaths(fixture([provider()]));
  const tampered = structuredClone(index);
  tampered.providers[0].paths.push(path({ url: "https://b.test/x", path: "/x" }));
  assert.ok(auditProviderPaths(tampered).some((problem) => /pathCount|population\.pathsRead/.test(problem)));

  const uncounted = structuredClone(index);
  uncounted.providers[0].endpointCount = null;
  assert.ok(auditProviderPaths(uncounted).some((problem) => /old endpoints count is not kept/.test(problem)));
});

test("the committed R127 capture really read paths, re-derived prices, and decided liveness by path", () => {
  assert.equal(sample.id, "r127");
  assert.equal(sample.providers.length >= 30, true);
  assert.equal(committed.population.pathsRead > 0, true);
  assert.equal(committed.population.challenges402 > 0, true);
  assert.equal(committed.population.pathAnswered > 0, true);
  const derived = deriveProviderPaths(sample);
  assert.deepEqual(committed.population, derived.population);
  assert.deepEqual(auditProviderPaths(committed), []);
  for (const provider of committed.providers) {
    if (provider.pathCount === 0) continue;
    assert.ok(Array.isArray(provider.paths) && provider.paths.length === provider.pathCount);
    assert.equal(provider.answerState, provider.paths.some((p) => p.state === "live") ? "answered" : "not-answered");
    assert.match(provider.pathReadOn, /^\d{4}-\d{2}-\d{2}$/);
  }
});

/** #783 — the rendered figure comes from the 402; the page's figure is an aid, and a mismatch is never smoothed. */
test("a challenge amount renders as its own dollars, never rounded into the page's figure", () => {
  assert.equal(formatMicroUsd(5000), "$0.005");
  assert.equal(formatMicroUsd(1000), "$0.001");
  assert.equal(formatMicroUsd(1234), "$0.001234");
  assert.equal(formatMicroUsd(1_000_000), "$1");
  assert.equal(formatMicroUsd(null), null);
  assert.equal(formatMicroUsd(-1), null);
});

test("a page figure that differs from the 402 is flagged and never becomes the price", () => {
  const index = deriveProviderPaths(
    fixture([provider({ paths: [path({ pagePriceUsd: 0.001, pagePriceText: "$0.001", challenge: challenge(402, [5000]) })] })]),
  );
  const row = index.providers[0].paths[0];
  assert.equal(row.challengePriceMicroUsd, 5000);
  assert.equal(row.challengePriceText, "$0.005", "the price is the challenge amount");
  assert.equal(row.pagePriceText, "$0.001", "the page figure is kept only as the aid");
  assert.equal(row.disagreement, true);
  assert.match(row.disagreementText, /page says \$0\.001, 402 says \$0\.005/);
  assert.equal(index.providers[0].disagreementCount, 1);
  assert.equal(index.population.pageAidDisagreements, 1);
});

test("a host whose probes never return a 402 has no challenge price and says why", () => {
  const unreadable = deriveProviderPaths(
    fixture([
      provider({
        host: "e.test",
        page: "https://logicnodes.io/observatory/p/e.test",
        paths: [path({ url: "https://e.test/x", path: "/x", probe: probe(422), challenge: challenge(422) })],
      }),
    ]),
  );
  assert.equal(unreadable.providers[0].challengeState, "unreadable");
  assert.match(unreadable.providers[0].challengeNote, /HTTP 422/);
  assert.equal(unreadable.providers[0].challengePriceMicroUsd, undefined);
  assert.equal(unreadable.providers[0].paths[0].challengePriceMicroUsd, null);
  assert.equal(unreadable.providers[0].paths[0].challengePriceText, null);
  assert.equal(unreadable.population.pageAidDisagreements, 0);
  assert.equal(unreadable.population.providersWithoutReadableChallenge, 1);

  assert.equal(deriveChallengeState([]).challengeState, "no-listed-path");
});

test("the guard refuses a disagreement relabelled as agreement or a page figure used as the price", () => {
  const index = deriveProviderPaths(
    fixture([provider({ paths: [path({ pagePriceUsd: 0.001, pagePriceText: "$0.001", challenge: challenge(402, [5000]) })] })]),
  );
  const asAgreement = structuredClone(index);
  asAgreement.providers[0].paths[0].pageVerdict = "matched";
  assert.ok(auditProviderPaths(asAgreement).some((problem) => /pageVerdict|disagreement/.test(problem)));

  const pageAsPrice = structuredClone(index);
  pageAsPrice.providers[0].paths[0].challengePriceText = "$0.001";
  pageAsPrice.providers[0].paths[0].challengePriceMicroUsd = 1000;
  assert.ok(auditProviderPaths(pageAsPrice).some((problem) => /challengePrice/.test(problem)));
});

test("the committed record prices from a challenge, dates it, and flags every disagreement", () => {
  const rows = committed.providers.flatMap((provider) => provider.paths);
  const priced = rows.filter((row) => row.challengePriceMicroUsd !== null);
  assert.equal(priced.length, committed.population.pricedPaths);
  assert.ok(priced.length > 0);
  for (const row of priced) {
    assert.match(row.challengePriceText, /^\$[0-9]/);
    assert.equal(row.challengeReadOn, row.probe.readOn, "the price is dated by the fetch that read it");
    assert.match(committed.sampledOn, /^\d{4}-\d{2}-\d{2}$/);
  }
  const disagreements = priced.filter((row) => row.disagreement);
  assert.equal(disagreements.length, committed.population.pageAidDisagreements);
  for (const row of disagreements) {
    assert.notEqual(row.challengePriceText, row.pagePriceText, "a flagged disagreement is not shown as agreement");
    assert.match(row.disagreementText, /402 says/);
  }
  for (const provider of committed.providers) {
    assert.equal(provider.challengeState === "unreadable" ? provider.paths.every((row) => row.challengePriceMicroUsd === null) : true, true);
    if (provider.challengeState === "unreadable") assert.match(provider.challengeNote, /no readable 402/);
  }
});

#!/usr/bin/env node
/**
 * Tests for the root-404 host liveness classifier, the guard, and the atlas probe (#1379).
 *
 * The classifier's done-when is the fixture; these tests also prove the guard can fail, and drive a
 * mock-fetch probe so the discovery + resource probe is exercised without touching the network.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  HANDLER_KINDS,
  HANDLER_STATES,
  HOST_LIVENESS_SCHEMA,
  HOST_STATES,
  buildHostLiveness,
  classifyHandlerLive,
  classifyHostState,
  extractManifestResources,
  manifestRouteLists,
  summarizeManifestlessAlternates,
} from "./lib/host-state.mjs";
import { createHostGate, parseHostList, probeHost, probeSnapshot, sampleResources } from "./atlas-probe.mjs";
import { evaluateHostState, loadHostStateSite } from "./check-host-state.mjs";

test("a root-404 host with a 402 resource is live with its count", () => {
  const row = classifyHostState({
    host: "live.example",
    rootStatus: 404,
    discoveryStatus: 200,
    resourcesTotal: 2,
    resources: [
      { url: "https://live.example/404", status: 404 },
      { url: "https://live.example/402", status: 402 },
    ],
  });
  assert.equal(row.state, HOST_STATES.LIVE);
  assert.equal(row.live, true);
  assert.equal(row.resourceCount, 1);
  assert.equal(row.probedUrl, "https://live.example/402");
  assert.equal(row.rootUrl, "https://live.example/");
  assert.equal(row.discoveryUrl, "https://live.example/.well-known/x402");
});

test("a discovery file whose resources all 404/405 is discovery-only, not live", () => {
  const row = classifyHostState({
    host: "discovery-only.example",
    rootStatus: 404,
    discoveryStatus: 200,
    resourcesTotal: 2,
    resources: [
      { url: "https://discovery-only.example/a", status: 404 },
      { url: "https://discovery-only.example/b", status: 405 },
    ],
  });
  assert.equal(row.state, HOST_STATES.DISCOVERY_ONLY);
  assert.equal(row.live, false);
  assert.equal(row.resourceCount, 0);
  assert.match(row.reason, /none answered 402/);
});

test("a rate-limited host is discovery-only with the 429 named, never 'no 402' and never dead", () => {
  const row = classifyHostState({
    host: "limited.example",
    rootStatus: 404,
    discoveryStatus: 200,
    resourcesTotal: 1,
    resources: [
      {
        url: "https://limited.example/paid",
        status: 429,
        outcome: "rate-limited",
        rateLimit: { limit: "120", remaining: "0", reset: "60", retryAfter: null },
      },
    ],
  });
  assert.equal(row.state, HOST_STATES.DISCOVERY_ONLY);
  assert.equal(row.live, false);
  assert.match(row.reason, /rate-limited \(HTTP 429\)/);
  assert.match(row.reason, /limit 120, remaining 0, reset 60/);
  assert.match(row.reason, /not "no x402"/);
});

test("a root-404 host with no discovery file stays dead", () => {
  const row = classifyHostState({ host: "dead.example", rootStatus: 404, discoveryStatus: 404, resources: [] });
  assert.equal(row.state, HOST_STATES.DEAD);
  assert.equal(row.live, false);
  assert.equal(row.resourceCount, 0);
  assert.equal(row.probedUrl, "https://dead.example/.well-known/x402");
});

test("a discovery file without a resource sample is not live and not dead", () => {
  const row = classifyHostState({
    host: "unprobed.example",
    rootStatus: 404,
    discoveryStatus: 200,
    resourcesTotal: 4,
    resources: [],
  });
  assert.equal(row.state, HOST_STATES.DISCOVERY_UNPROBED);
  assert.equal(row.live, false);
  assert.equal(row.resourceCount, 0);
});

test("a host with no .well-known/x402 but /openapi.json 200 is alternate discovery, never no discovery", () => {
  const row = classifyHostState({
    host: "alt-openapi.example",
    rootStatus: 404,
    discoveryStatus: 404,
    discoveryJsonStatus: 404,
    openapiStatus: 200,
    resources: [],
  });
  assert.equal(row.state, HOST_STATES.ALTERNATE_DISCOVERY);
  assert.equal(row.live, false);
  assert.equal(row.discoverySource, "openapi");
  assert.equal(row.discoveryPath, "/openapi.json");
  assert.equal(row.probedUrl, "https://alt-openapi.example/openapi.json");
  assert.doesNotMatch(row.reason, /no documented paid path/i);
});

test("when /openapi.json is 404 the probe reads /llms.txt as the second alternate", () => {
  const row = classifyHostState({
    host: "alt-llms.example",
    rootStatus: 404,
    discoveryStatus: 404,
    discoveryJsonStatus: 404,
    openapiStatus: 404,
    llmsStatus: 200,
    resources: [],
  });
  assert.equal(row.state, HOST_STATES.ALTERNATE_DISCOVERY);
  assert.equal(row.discoverySource, "llms");
  assert.equal(row.discoveryPath, "/llms.txt");
  assert.equal(row.probedUrl, "https://alt-llms.example/llms.txt");
});

test("all four discovery files 404 is labelled no documented paid path, not dead", () => {
  const row = classifyHostState({
    host: "none.example",
    rootStatus: 404,
    discoveryStatus: 404,
    discoveryJsonStatus: 404,
    openapiStatus: 404,
    llmsStatus: 404,
    resources: [],
  });
  assert.equal(row.state, HOST_STATES.DEAD);
  assert.match(row.reason, /no documented paid path/i);
  assert.match(row.reason, /not a dead seller/i);
});

test("probeHost reads openapi.json then llms.txt when /.well-known/x402 is absent", async () => {
  const routes = new Map([
    ["https://alt.example/", new Response("not found", { status: 404 })],
    ["https://alt.example/.well-known/x402", new Response("missing", { status: 404 })],
    ["https://alt.example/.well-known/x402.json", new Response("missing", { status: 404 })],
    ["https://alt.example/openapi.json", new Response(JSON.stringify({ openapi: "3.1.0", paths: {} }), { status: 200 })],
    ["https://alt.example/llms.txt", new Response("never reached", { status: 200 })],
  ]);
  const fetchImpl = async (url) => routes.get(String(url)) ?? new Response("missing", { status: 404 });
  const row = await probeHost("alt.example", { fetchImpl });
  assert.equal(row.discoveryStatus, 404);
  assert.equal(row.openapiStatus, 200);
  assert.equal(row.llmsStatus, null);
  assert.equal(row.discoverySource, "openapi");
  assert.equal(row.discoverySourceUrl, "https://alt.example/openapi.json");

  const llmsRoutes = new Map(routes);
  llmsRoutes.set("https://alt.example/openapi.json", new Response("missing", { status: 404 }));
  const llmsRow = await probeHost("alt.example", {
    fetchImpl: async (url) => llmsRoutes.get(String(url)) ?? new Response("missing", { status: 404 }),
  });
  assert.equal(llmsRow.openapiStatus, 404);
  assert.equal(llmsRow.llmsStatus, 200);
  assert.equal(llmsRow.discoverySource, "llms");
  assert.equal(llmsRow.discoverySourceUrl, "https://alt.example/llms.txt");
});

test("the string no discovery fails when openapi.json or llms.txt answers 200", () => {
  // The guard's rule is the classifier: a 404 x402 file with a 200 alternate is alternate-discovery,
  // so no generated row can be labelled dead/no documented paid path while openapi/llms answers 200.
  for (const input of [
    { host: "a.example", rootStatus: 404, discoveryStatus: 404, openapiStatus: 200, resources: [] },
    { host: "b.example", rootStatus: 404, discoveryStatus: 404, openapiStatus: 404, llmsStatus: 200, resources: [] },
  ]) {
    const row = classifyHostState(input);
    assert.notEqual(row.state, HOST_STATES.DEAD);
    assert.equal(row.state, HOST_STATES.ALTERNATE_DISCOVERY);
    assert.equal(row.discoverySource !== null, true);
  }
});

test("the manifestless alternates record re-derives 1,393 manifestless, 737 alternate, 656 none", () => {
  const summary = summarizeManifestlessAlternates({
    at: "2026-12-24T23:19:55.896514+00:00",
    schema: "manifestless-sellers/1",
    population: { non_vercel_sellers: 4982, manifest_at_well_known_x402: 3589, manifestless: 1393 },
    alternates: {
      counts: { "/agent.json": 12, "/llms.txt": 445, "/openapi.json": 659, "/mcp.json": 27 },
      openapi_or_llms: 735,
      any_of_four: 737,
      none: 656,
    },
  });
  assert.equal(summary.manifestless, 1393);
  assert.equal(summary.alternates.openapi, 659);
  assert.equal(summary.alternates.llms, 445);
  assert.equal(summary.alternates.mcp, 27);
  assert.equal(summary.alternates.agent, 12);
  assert.equal(summary.alternates.any, 737);
  assert.equal(summary.alternates.none, 656);
});

test("the manifest reader extracts URL strings, relative paths, METHOD /path and object shapes", () => {
  const resources = extractManifestResources(
    {
      resources: [
        "https://api.example/paid",
        "GET /api/v1/signals/featured",
        "/relative/path",
        { url: "/obj/url", method: "POST" },
        { resource: "https://api.example/paid" },
      ],
    },
    "api.example",
  );
  assert.deepEqual(
    resources.map((resource) => resource.url),
    [
      "https://api.example/paid",
      "https://api.example/api/v1/signals/featured",
      "https://api.example/relative/path",
      "https://api.example/obj/url",
    ],
  );
  assert.equal(resources[1].method, "GET");
  assert.equal(resources[3].method, "POST");
});

test("the manifest reader reads services[], tools[], bazaar.routes[] and a bare resource (#1537)", () => {
  const manifest = {
    x402Version: 2,
    services: [{ route: "/v1/address-validate", method: "POST", price: "$0.001", amount_atomic: "1000" }],
    tools: [{ route: "POST /api/v1/audit", price_usd: 1.5 }],
    bazaar: { routes: ["GET /x402/tron/check?address=T..."] },
    resource: "https://api.example/witness",
  };
  const resources = extractManifestResources(manifest, "api.example");
  assert.deepEqual(
    resources.map((resource) => [resource.key, resource.method ?? null, resource.url]),
    [
      ["services[]", "POST", "https://api.example/v1/address-validate"],
      ["tools[]", "POST", "https://api.example/api/v1/audit"],
      ["bazaar.routes[]", "GET", "https://api.example/x402/tron/check?address=T..."],
      ["resource", null, "https://api.example/witness"],
    ],
  );
});

test("a manifest with none of the route-list keys is an empty route list, not an error", () => {
  assert.deepEqual(extractManifestResources({ openapi: "https://api.example/openapi.json" }, "api.example"), []);
  assert.deepEqual(extractManifestResources({ bazaar: { routes: [] } }, "api.example"), []);
  assert.deepEqual(manifestRouteLists({ resources: ["/a"], services: [] }).map((entry) => entry.key), ["resources[]"]);
});

test("one URL listed under two keys is one route and keeps the method it was first read with", () => {
  const resources = extractManifestResources(
    { resources: ["/same"], services: [{ url: "/same", method: "POST" }] },
    "api.example",
  );
  assert.equal(resources.length, 1);
  assert.equal(resources[0].key, "resources[]");
  assert.equal(resources[0].method, "POST");
});

test("the probe host list reader accepts snapshots, recovery files, JSON arrays and JSONL", () => {
  assert.deepEqual(parseHostList(JSON.stringify({ hosts: [{ host: "b.example" }, { host: "a.example" }] })), [
    "a.example",
    "b.example",
  ]);
  assert.deepEqual(parseHostList(JSON.stringify({ discovery: [{ host: "c.example" }] })), ["c.example"]);
  assert.deepEqual(parseHostList(JSON.stringify(["d.example", "e.example"])), ["d.example", "e.example"]);
  assert.deepEqual(parseHostList('{"origin":"https://f.example"}\n{"host":"g.example"}\n'), ["f.example", "g.example"]);
});

test("the resource sample is deterministic every-nth sorted by URL", () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({ url: `https://h.example/${i}` }));
  const sample = sampleResources(entries, 4);
  assert.deepEqual(
    sample.map((entry) => entry.url),
    ["https://h.example/0", "https://h.example/2", "https://h.example/5", "https://h.example/7"],
  );
});

test("probeHost reads the root, the discovery file and its resources through fetch", async () => {
  const routes = new Map([
    ["https://p.example/", new Response("not found", { status: 404 })],
    [
      "https://p.example/.well-known/x402",
      new Response(
        JSON.stringify({
          resources: ["https://p.example/paid", { url: "/other", method: "POST" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ],
  ]);
  const fetchImpl = async (url) => routes.get(String(url)) ?? new Response("missing", { status: 404 });
  const row = await probeHost("p.example", { fetchImpl });
  assert.equal(row.rootStatus, 404);
  assert.equal(row.discoveryStatus, 200);
  assert.equal(row.resourcesTotal, 2);
  assert.deepEqual(
    row.resources.map((resource) => resource.url),
    ["https://p.example/paid", "https://p.example/other"],
  );
});

test("the per-host gate holds 8 in flight to one host while other hosts keep running", async () => {
  const gate = createHostGate(8);
  let busy = 0;
  let peak = 0;
  const task = async () => {
    busy += 1;
    peak = Math.max(peak, busy);
    await new Promise((resolve) => setTimeout(resolve, 5));
    busy -= 1;
  };
  await Promise.all(Array.from({ length: 40 }, () => gate.run("one.example", task)));
  assert.equal(peak, 8, `peak per host was ${peak}, not 8`);
  assert.deepEqual(gate.inFlight(), {});

  /** A second host is not blocked by the first host's queue. */
  let otherRan = false;
  const held = Array.from({ length: 8 }, () => gate.run("first.example", () => new Promise((resolve) => setTimeout(resolve, 20))));
  await gate.run("second.example", async () => {
    otherRan = true;
  });
  assert.equal(otherRan, true);
  await Promise.all(held);
});

test("probeSnapshot caps concurrent requests per host and states the cap in its summary", async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === "https://cap.example/") return new Response("nope", { status: 404 });
    if (target === "https://cap.example/.well-known/x402") {
      const resources = Array.from({ length: 24 }, (_, i) => `https://cap.example/r${i}`);
      return new Response(JSON.stringify({ resources }), { status: 200, headers: { "content-type": "application/json" } });
    }
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return new Response("pay", { status: 402 });
  };
  /** A global pool of 24 is the R497 fleet setting; the per-host cap must still be 8. */
  const snapshot = await probeSnapshot(["cap.example"], { fetchImpl, sample: 0, concurrency: 24, timeoutMs: 1000 });
  assert.equal(snapshot.summary.perHostConcurrency, 8);
  assert.equal(snapshot.summary.globalConcurrency, 24);
  assert.equal(peak, 8, `peak per host was ${peak}, not 8`);
});

test("a 429 on a resource is kept as rate-limited with the host's limits in the snapshot", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === "https://limited.example/") return new Response("nope", { status: 404 });
    if (target === "https://limited.example/.well-known/x402") {
      return new Response(JSON.stringify({ resources: ["https://limited.example/paid"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("slow down", {
      status: 429,
      headers: { "retry-after": "0", "x-ratelimit-limit": "120", "x-ratelimit-reset": "60" },
    });
  };
  const snapshot = await probeSnapshot(["limited.example"], { fetchImpl, sample: 0, concurrency: 2, timeoutMs: 1000 });
  const resource = snapshot.hosts[0].resources[0];
  assert.equal(resource.status, 429);
  assert.equal(resource.outcome, "rate-limited");
  assert.equal(resource.rateLimit.limit, "120");
  assert.deepEqual(snapshot.summary.rateLimitedHosts, ["limited.example"]);
});

test("probeSnapshot classifies resources and writes the committed snapshot schema", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === "https://l.example/") return new Response("nope", { status: 404 });
    if (target === "https://l.example/.well-known/x402") {
      return new Response(
        JSON.stringify({ resources: ["https://l.example/paid", "https://l.example/missing"] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target === "https://l.example/paid") return new Response("pay", { status: 402 });
    return new Response("missing", { status: 404 });
  };
  const snapshot = await probeSnapshot(["l.example"], { fetchImpl, sample: 0, concurrency: 2, timeoutMs: 1000 });
  assert.equal(snapshot.schema, HOST_LIVENESS_SCHEMA);
  assert.equal(snapshot.hosts.length, 1);
  assert.equal(snapshot.hosts[0].resourcesProbed, 2);
  const view = buildHostLiveness(snapshot);
  assert.equal(view.rows[0].state, HOST_STATES.LIVE);
  assert.equal(view.rows[0].resourceCount, 1);
});

test("the probe records the host payee once with its sample count and multi-payee only on a second distinct payTo", async () => {
  const A = "0x1111111111111111111111111111111111111111";
  const B = "0x2222222222222222222222222222222222222222";
  const ZERO = "0x0000000000000000000000000000000000000000";
  const challenge = (accepts) => JSON.stringify({ x402Version: 2, accepts });
  const makeFetch = (byUrl) => async (url) => {
    const target = String(url);
    const hit = byUrl[target];
    if (hit) return hit();
    return new Response("missing", { status: 404 });
  };
  const discovery = (host, resources) => () =>
    new Response(JSON.stringify({ resources }), { status: 200, headers: { "content-type": "application/json" } });
  const paid = (accepts) => () => new Response(challenge(accepts), { status: 402, headers: { "content-type": "application/json" } });
  const hostRoot = () => new Response("not found", { status: 404 });

  const single = await probeSnapshot(["single.example"], {
    sample: 0,
    concurrency: 2,
    timeoutMs: 1000,
    fetchImpl: makeFetch({
      "https://single.example/": hostRoot,
      "https://single.example/.well-known/x402": discovery("single.example", ["/a", "/b"]),
      "https://single.example/a": paid([{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: A }]),
      "https://single.example/b": paid([{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: A.toUpperCase() }]),
    }),
  });
  assert.equal(single.hosts[0].payee, A);
  assert.equal(single.hosts[0].sampleCount, 2);
  assert.equal(single.hosts[0].multiPayee, false);
  const singleView = buildHostLiveness(single);
  assert.equal(singleView.rows[0].payee, A);
  assert.equal(singleView.rows[0].sampleCount, 2);

  const multi = await probeSnapshot(["payee-multi.example"], {
    sample: 0,
    concurrency: 2,
    timeoutMs: 1000,
    fetchImpl: makeFetch({
      "https://payee-multi.example/": hostRoot,
      "https://payee-multi.example/.well-known/x402": discovery("payee-multi.example", ["/a", "/b"]),
      "https://payee-multi.example/a": paid([{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: A }]),
      "https://payee-multi.example/b": paid([{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: B }]),
    }),
  });
  assert.equal(multi.hosts[0].payee, null);
  assert.deepEqual(multi.hosts[0].payees, [A, B]);
  assert.equal(multi.hosts[0].sampleCount, 2);
  assert.equal(multi.hosts[0].multiPayee, true);
  assert.equal(buildHostLiveness(multi).rows[0].multiPayee, true);

  const zero = await probeSnapshot(["api.cleave.fi"], {
    sample: 0,
    concurrency: 2,
    timeoutMs: 1000,
    fetchImpl: makeFetch({
      "https://api.cleave.fi/": hostRoot,
      "https://api.cleave.fi/.well-known/x402": discovery("api.cleave.fi", ["/paid"]),
      "https://api.cleave.fi/paid": paid([{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: ZERO }]),
    }),
  });
  assert.equal(zero.hosts[0].resources[0].payToLabel, "payTo: zero");
  assert.equal(zero.hosts[0].resources[0].zeroPayTo, true);
  assert.deepEqual(zero.hosts[0].resources[0].payees, []);
  assert.equal(zero.hosts[0].payee, null);
  assert.equal(zero.hosts[0].sampleCount, 1);
  assert.equal(zero.hosts[0].zeroPayToRoutes, 1);
  assert.equal(zero.hosts[0].multiPayee, false);
  const zeroView = buildHostLiveness(zero);
  assert.deepEqual(zeroView.rows[0].payToLabels, [{ url: "https://api.cleave.fi/paid", label: "payTo: zero" }]);

  const oneRoute = await probeSnapshot(["one-route.example"], {
    sample: 0,
    concurrency: 2,
    timeoutMs: 1000,
    fetchImpl: makeFetch({
      "https://one-route.example/": hostRoot,
      "https://one-route.example/.well-known/x402": discovery("one-route.example", ["/a"]),
      "https://one-route.example/a": paid([
        { scheme: "exact", network: "eip155:8453", amount: "1", payTo: A },
        { scheme: "exact", network: "eip155:8453", amount: "1", payTo: B },
      ]),
    }),
  });
  assert.equal(oneRoute.hosts[0].sampleCount, 1);
  assert.deepEqual(oneRoute.hosts[0].payees, [A, B]);
  assert.equal(oneRoute.hosts[0].multiPayee, false);
});

test("the handler sub-state treats 410 as broken (strict) and a healthy 200 sample as challenge-only", () => {
  const strict410 = classifyHandlerLive({
    paidNow: 402,
    rootNow: 200,
    controlPathNow: 404,
    samplePaths: { "/api/try": 410 },
  });
  assert.equal(strict410.handlerState, HANDLER_STATES.HANDLER_BROKEN);
  assert.equal(strict410.handlerKind, HANDLER_KINDS.STRICT);
  assert.equal(strict410.handlerSamplePath, "/api/try");
  assert.equal(strict410.handlerSampleStatus, 410);

  const healthy = classifyHandlerLive({
    paidNow: 402,
    rootNow: 200,
    controlPathNow: 404,
    samplePaths: { "/api/try": 200 },
  });
  assert.equal(healthy.handlerState, HANDLER_STATES.CHALLENGE_ONLY);
  assert.equal(healthy.handlerKind, null);

  const notLive = classifyHandlerLive({ paidNow: 410, samplePaths: { "/api/try": 503 } });
  assert.equal(notLive.handlerState, null);
});

test("the committed guard passes on the real tree", () => {
  const problems = evaluateHostState(loadHostStateSite());
  assert.deepEqual(problems, []);
});

test("the guard catches a discovery-only row promoted to live", () => {
  const site = loadHostStateSite();
  const row = site.generated.rows.find((entry) => entry.state === "discovery-only");
  assert.ok(row, "the fixture data must contain a discovery-only row");
  row.state = "live";
  row.live = true;
  row.resourceCount = 1;
  row.probedUrl = "https://discovery-only.example/402";
  row.probedUrls = [row.probedUrl];
  assert.match(evaluateHostState(site).join("\n"), /discovery-only|resourceCount|402 probe rows/);
});

test("the guard catches a dead row called live", () => {
  const site = loadHostStateSite();
  const row = site.generated.rows.find((entry) => entry.state === "dead");
  assert.ok(row, "the snapshot must contain a dead row");
  row.live = true;
  row.resourceCount = 1;
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /dead row is flagged live|generated view disagrees/);
});

test("the guard fails a no-discovery claim when openapi/llms answers 200", () => {
  const site = loadHostStateSite();
  const row = site.generated.rows.find((entry) => entry.state === "dead");
  assert.ok(row, "the snapshot must contain a no-documented-paid-path row");
  const source = site.snapshot.hosts.find((entry) => entry.host === row.host);
  assert.ok(source, "the dead row must come from the snapshot");
  source.openapiStatus = 200;
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /openapi\.json answered 200|disagrees with the snapshot/);
});

test("the guard catches a page that stops stating the probed URL", () => {
  const site = loadHostStateSite();
  // #1903: the row rendering lives in LivenessHostRows.tsx; mutating the page alone is caught by the
  // "does not render LivenessHostRows" rule, and mutating the rows catches the probed-URL rule.
  site.rowsSource = site.rowsSource.replaceAll("row.probedUrl", "row.host");
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /the liveness rows do not print each row's probed URL/);
});

test("the guard catches a page that stops rendering the liveness rows", () => {
  const site = loadHostStateSite();
  site.pageSource = site.pageSource.replaceAll("LivenessHostRows", "HostRows");
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /does not render LivenessHostRows/);
});

test("the guard catches a stale generated view", () => {
  const site = loadHostStateSite();
  site.generated.summary.counts.live += 1;
  assert.match(evaluateHostState(site).join("\n"), /disagrees with the snapshot/);
});

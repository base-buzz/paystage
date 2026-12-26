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
  MANIFEST_RESOURCES_SCHEMA,
  manifestResourceHosts,
  summarizeManifestResources,
  HANDLER_STATES,
  HOST_LIVENESS_SCHEMA,
  HOST_STATES,
  buildHostLiveness,
  classifyHandlerLive,
  classifyHostState,
  extractManifestResources,
  isUnresolvedResource,
  parseMethodPrefixed,
  UNRESOLVED_SHAPE_LABEL,
} from "./lib/host-state.mjs";
import { parseHostList, probeHost, probeSnapshot, sampleResources } from "./atlas-probe.mjs";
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

test("#1588: /payable resolves to its manifest origin and POST /api/... keeps its method", () => {
  const resources = extractManifestResources(
    { resources: ["/payable", "POST /api/auth/forecast-requests"] },
    "payable.nsgoods.org",
  );
  assert.equal(resources.advertised, 2);
  assert.deepEqual(resources[0], { url: "https://payable.nsgoods.org/payable" });
  assert.deepEqual(resources[1], { url: "https://payable.nsgoods.org/api/auth/forecast-requests", method: "POST" });
  assert.deepEqual(parseMethodPrefixed("POST /api/x"), { method: "POST", path: "/api/x" });
  assert.deepEqual(parseMethodPrefixed("POST"), { method: "POST", path: null });
});

test("#1588: an unresolvable shape is labelled, keeps the manifest total, and is never a probe target", () => {
  const manifest = { resources: ["https://h.example/ok", "POST", "a sentence", "mailto:x@y.z", "//host/x"] };
  const resources = extractManifestResources(manifest, "h.example");
  assert.equal(resources.advertised, manifest.resources.length);
  assert.equal(resources.length, manifest.resources.length);
  assert.equal(resources[0].url, "https://h.example/ok");
  for (const resource of resources.slice(1)) {
    assert.equal(resource.url, null);
    assert.equal(resource.label, UNRESOLVED_SHAPE_LABEL);
    assert.equal(isUnresolvedResource(resource), true);
  }
  assert.equal(isUnresolvedResource(resources[0]), false);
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

test("#1588: an unresolvable manifest shape is never fetched, and POST /api/... is probed on its path", async () => {
  const fetched = [];
  const routes = new Map([
    ["https://s.example/", new Response("not found", { status: 404 })],
    [
      "https://s.example/.well-known/x402",
      new Response(JSON.stringify({ resources: ["/payable", "POST /api/paid", "POST", "a sentence"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ],
    ["https://s.example/payable", new Response("pay", { status: 402 })],
    ["https://s.example/api/paid", new Response("pay", { status: 402 })],
  ]);
  const fetchImpl = async (url, init) => {
    fetched.push({ url: String(url), method: init?.method ?? "GET" });
    return routes.get(String(url)) ?? new Response("missing", { status: 404 });
  };
  const snapshot = await probeSnapshot(["s.example"], { fetchImpl, sample: 0, concurrency: 2, timeoutMs: 1000 });
  const row = snapshot.hosts[0];
  assert.equal(row.resourcesTotal, 4);
  assert.equal(row.resourcesUnresolved, 2);
  assert.equal(row.resourcesProbed, 2);
  const unresolved = row.resources.filter((resource) => resource.label === UNRESOLVED_SHAPE_LABEL);
  assert.deepEqual(
    unresolved.map((resource) => resource.raw).sort(),
    ["POST", "a sentence"],
  );
  assert.ok(unresolved.every((resource) => resource.url === null && resource.status === null));
  // The two unresolvable shapes reached no fetch: no request URL carries a bare method or a sentence.
  assert.ok(!fetched.some((call) => call.url.endsWith("/POST") || call.url.includes("sentence") || call.url.includes("%20")));
  const payable = fetched.find((call) => call.url === "https://s.example/payable");
  assert.ok(payable, "/payable resolved against the manifest origin and was probed");
  const view = buildHostLiveness(snapshot);
  assert.equal(view.rows[0].state, HOST_STATES.LIVE);
  assert.equal(view.rows[0].resourceCount, 2);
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

test("#1588: the committed manifest capture resolves 5,986 of 6,120, with 134 shapes and none unresolved", () => {
  const site = loadHostStateSite();
  assert.equal(site.manifestResources.schema, MANIFEST_RESOURCES_SCHEMA);
  const derived = summarizeManifestResources(site.manifestResources);
  assert.equal(derived.advertised, 6120);
  assert.deepEqual(derived.counts, { absolute: 5986, relative: 78, methodPrefixed: 56, unresolved: 0 });
  assert.equal(derived.shaped, 134);
  assert.equal(derived.validResourceLine, "5,986 of 6,120");
  assert.equal(derived.validResourceCount, 5986);
  assert.equal(derived.validResourceTotal, 6120);
  const hosts = manifestResourceHosts(site.manifestResources);
  assert.equal(hosts.reduce((n, row) => n + row.shaped, 0), 134);
  assert.ok(hosts.some((row) => row.host === "payable.nsgoods.org"));
  assert.ok(hosts.some((row) => row.examples.some((example) => example.method === "POST")));
});

test("#1588: the committed sweep counted exactly the 134 shapes (and 15 absolute failures) as status 0", () => {
  const site = loadHostStateSite();
  const zero = site.sweep.results.filter((row) => String(row.status) === "0");
  assert.equal(zero.length, 149);
  const nonUrl = zero.filter((row) => !/^https?:\/\//i.test(String(row.url)));
  assert.equal(nonUrl.length, 134);
  assert.ok(nonUrl.every((row) => !row.url.startsWith("http")));
  // Every non-URL status-0 row is a string the resolver now resolves or labels, never a probe target.
  for (const row of nonUrl) {
    assert.equal(typeof row.url, "string");
    assert.ok(row.url.length > 0);
  }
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

test("#1588: the guard refuses a relative URL counted as a probe", () => {
  const site = loadHostStateSite();
  const row = site.snapshot.hosts.find((host) => Array.isArray(host.resources) && host.resources.some((r) => r.status !== null));
  assert.ok(row, "the snapshot must contain a probed resource");
  const resource = row.resources.find((r) => r.status !== null);
  resource.url = "/payable";
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /a resource counted as probed is not an absolute URL/);
});

test("#1588: the guard refuses a valid-resource count that the capture does not re-derive", () => {
  const site = loadHostStateSite();
  site.generated.manifestResources.validResourceLine = "6,120 of 6,120";
  assert.match(evaluateHostState(site).join("\n"), /manifestResources\.validResourceLine/);
});

test("#1588: the guard refuses a capture whose shapes are relabelled unresolved", () => {
  const site = loadHostStateSite();
  const host = site.manifestResources.manifests.find((entry) => entry.resources.includes("/payable"));
  assert.ok(host, "the capture must contain the /payable shape");
  site.manifestResources.manifests = [{ host: host.host, resources: ["POST"] }];
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /labels 1 shapes unresolved|advertises 1 strings|absolute URLs/);
});

test("#1588: the guard refuses an unresolved shape that carries a status", () => {
  const site = loadHostStateSite();
  site.snapshot.hosts.push({
    host: "shape.example",
    rootStatus: 404,
    discoveryStatus: 200,
    resourcesTotal: 1,
    resourcesProbed: 0,
    resources: [{ url: null, raw: "POST", method: "POST", status: 0, error: null, label: UNRESOLVED_SHAPE_LABEL }],
  });
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /an unresolved shape carries status/);
});

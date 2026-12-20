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
  CHALLENGE_STATES,
  HOST_LIVENESS_SCHEMA,
  HOST_STATES,
  buildHostLiveness,
  classify402Response,
  classifyHostState,
  extractManifestResources,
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
    if (target === "https://l.example/paid") {
      /* A 402 with a challenge: the bare status is a wall (see the #1751 tests), not a paid route. */
      return new Response(
        JSON.stringify({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1", payTo: "0x1111111111111111111111111111111111111111" }] }),
        { status: 402, headers: { "content-type": "application/json" } },
      );
    }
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
  site.pageSource = site.pageSource.replaceAll("row.probedUrl", "row.host");
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /does not print each row's probed URL/);
});

test("the guard catches a stale generated view", () => {
  const site = loadHostStateSite();
  site.generated.summary.counts.live += 1;
  assert.match(evaluateHostState(site).join("\n"), /disagrees with the snapshot/);
});

/**
 * #1751: a 402 is not one state. A 402 with no challenge is a wall (a Vercel disabled deployment, a
 * quota/trial limit), and counting it as a paid seller is the defect the row filed.
 */
test("a 402 with no challenge is a wall: deployment-disabled when Vercel says so, non-x402-402 otherwise", () => {
  const disabled = classify402Response({ status: 402, paymentChallenge: false, xVercelError: "DEPLOYMENT_DISABLED" });
  assert.equal(disabled.state, CHALLENGE_STATES.DEPLOYMENT_DISABLED);
  assert.equal(disabled.challenge, false);
  const quota = classify402Response({ status: 402, paymentChallenge: false, xVercelError: null });
  assert.equal(quota.state, CHALLENGE_STATES.NON_X402_402);
  const zambo = classify402Response({
    status: 402,
    accepts: [{ payTo: "0x1111111111111111111111111111111111111111" }],
  });
  assert.equal(zambo.state, CHALLENGE_STATES.X402);
  assert.equal(zambo.challenge, true);
  const header = classify402Response({ status: 402, paymentRequired: true });
  assert.equal(header.state, CHALLENGE_STATES.X402);
  /* A missing field is not a missing challenge: the oldest rows recorded only the status. */
  assert.equal(classify402Response({ status: 402 }).state, CHALLENGE_STATES.X402);
  assert.equal(classify402Response({ status: 404 }).state, null);
});

test("the host classifier never counts a wall as live and counts a challenged 402 as a manifestless seller", () => {
  const A = "0x1111111111111111111111111111111111111111";
  const base = { host: "h.example", rootStatus: 404, discoveryStatus: 200 };
  const wall = classifyHostState({
    ...base,
    resourcesTotal: 2,
    resources: [
      { url: "https://h.example/a", status: 402, paymentChallenge: false, xVercelError: "DEPLOYMENT_DISABLED" },
      { url: "https://h.example/b", status: 404 },
    ],
  });
  assert.equal(wall.state, HOST_STATES.DEPLOYMENT_DISABLED);
  assert.equal(wall.live, false);
  assert.equal(wall.resourceCount, 0);

  const quota = classifyHostState({
    ...base,
    resourcesTotal: 1,
    resources: [{ url: "https://h.example/a", status: 402, paymentChallenge: false }],
  });
  assert.equal(quota.state, HOST_STATES.NON_X402_402);
  assert.equal(quota.live, false);

  /* The challenge wins over a missing manifest: a seller, with the discovery gap recorded. */
  const manifestless = classifyHostState({
    host: "m.example",
    rootStatus: 404,
    discoveryStatus: 404,
    resourcesTotal: 1,
    resources: [{ url: "https://m.example/a", status: 402, paymentChallenge: true, payTo: A, payees: [A] }],
  });
  assert.equal(manifestless.state, HOST_STATES.LIVE);
  assert.equal(manifestless.live, true);
  assert.equal(manifestless.manifestless, true);
  assert.equal(manifestless.manifestState, "absent");

  /* A challenged route beside a wall route is still one paid seller, with the wall counted. */
  const mixed = classifyHostState({
    ...base,
    resourcesTotal: 2,
    resources: [
      { url: "https://h.example/a", status: 402, paymentChallenge: true, payTo: A },
      { url: "https://h.example/b", status: 402, paymentChallenge: false },
    ],
  });
  assert.equal(mixed.state, HOST_STATES.LIVE);
  assert.equal(mixed.wallCount, 1);
  assert.equal(mixed.manifestless, false);

  /* A root 402 that is a disabled deployment is not a live root. */
  const rootWall = classifyHostState({ host: "r.vercel.app", rootStatus: 402, discoveryStatus: 402, xVercelError: "DEPLOYMENT_DISABLED" });
  assert.equal(rootWall.state, HOST_STATES.DEPLOYMENT_DISABLED);
  assert.equal(rootWall.live, false);
});

test("the guard catches a 402 wall counted as live", () => {
  const site = loadHostStateSite();
  const row = site.generated.rows.find((entry) => entry.state === "live");
  assert.ok(row, "the snapshot must contain a live row");
  row.state = "deployment-disabled";
  row.live = true;
  const problems = evaluateHostState(site).join("\n");
  assert.match(problems, /disagrees with the snapshot/);
});

test("the probe writes the challenge evidence, so a Vercel wall is classed from the response and not guessed", async () => {
  const disabled = JSON.stringify({ error: { code: "402", message: "Payment required" } });
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === "https://w.example/") return new Response("nope", { status: 404 });
    if (target === "https://w.example/.well-known/x402") {
      return new Response(JSON.stringify({ resources: ["https://w.example/api/x"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (target === "https://w.example/api/x") {
      return new Response(disabled, {
        status: 402,
        headers: { "content-type": "application/json", "x-vercel-error": "DEPLOYMENT_DISABLED" },
      });
    }
    return new Response("missing", { status: 404 });
  };
  const snapshot = await probeSnapshot(["w.example"], { fetchImpl, sample: 0, concurrency: 2, timeoutMs: 1000 });
  const resource = snapshot.hosts[0].resources[0];
  assert.equal(resource.status, 402);
  assert.equal(resource.paymentChallenge, false);
  assert.equal(resource.xVercelError, "DEPLOYMENT_DISABLED");
  const view = buildHostLiveness(snapshot);
  assert.equal(view.rows[0].state, HOST_STATES.DEPLOYMENT_DISABLED);
  assert.equal(view.rows[0].live, false);
  assert.equal(view.summary.deploymentDisabledHosts, 1);
});

test("a known route lets a manifestless host be probed, and the snapshot says where the route came from", async () => {
  const A = "0x1111111111111111111111111111111111111111";
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === "https://no-manifest.example/") return new Response("nope", { status: 404 });
    if (target === "https://no-manifest.example/.well-known/x402") return new Response("missing", { status: 404 });
    if (target === "https://no-manifest.example/api/paid") {
      return new Response(JSON.stringify({ x402Version: 2, accepts: [{ payTo: A, amount: "1" }] }), {
        status: 402,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("missing", { status: 404 });
  };
  const knownRoutes = new Map([["no-manifest.example", ["https://no-manifest.example/api/paid"]]]);
  const snapshot = await probeSnapshot(["no-manifest.example"], {
    fetchImpl,
    sample: 0,
    concurrency: 1,
    timeoutMs: 1000,
    knownRoutes,
  });
  assert.equal(snapshot.hosts[0].routeSource, "known-route");
  assert.equal(snapshot.hosts[0].resourcesProbed, 1);
  const view = buildHostLiveness(snapshot);
  assert.equal(view.rows[0].state, HOST_STATES.LIVE);
  assert.equal(view.rows[0].manifestless, true);
  assert.equal(view.summary.manifestlessHosts, 1);
});

/**
 * #1766 / R679: the manifest is read before the nine conventional sample paths, and a host whose
 * manifest-advertised sample path is broken is labelled from the paid route, the sample and the
 * control path together.
 *
 * The probe is driven by a stub fetch, so nothing here touches the network. The committed R679
 * record is checked against its published figures by `scripts/check-manifest-sample-paths.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { probeHost } from "./probe-manifest-sample-paths.mjs";
import { candidatesFromManifest, classifyHandler, orderProbes } from "./lib/manifest-sample-paths.mjs";

/** A stub fetch over a path table: [status, body] per path, 404 for anything else. */
function stubFetch(table, calls) {
  return async (url) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const hit = table[path] ?? [404, "not found"];
    return { status: hit[0], text: async () => hit[1] };
  };
}

const MANIFEST = JSON.stringify({ x402Version: 2, resources: [{ url: "/api/v1/sandbox/exec" }] });

test("reads the manifest files first and probes the advertised path before the nine", async () => {
  const calls = [];
  const fetchImpl = stubFetch(
    {
      "/.well-known/x402": [200, MANIFEST],
      "/llms.txt": [404, ""],
      "/openapi.json": [404, ""],
      "/api/v1/sandbox/exec": [500, '{"error":"handler down"}'],
      "/paid/route": [402, "{}"],
      "/": [200, "root"],
    },
    calls,
  );
  const row = await probeHost({ host: "fixture.example", paidPath: "/paid/route" }, { fetchImpl, timeoutMs: 1000 });
  assert.deepEqual(calls.slice(0, 3), ["/.well-known/x402", "/llms.txt", "/openapi.json"]);
  assert.equal(calls[3], "/api/v1/sandbox/exec");
  assert.deepEqual(row.probes.filter((probe) => probe.source === "manifest").map((probe) => `${probe.path}:${probe.status}`), [
    "/api/v1/sandbox/exec:500",
  ]);
  const conventional = row.probes.filter((probe) => probe.source === "conventional");
  assert.equal(conventional.length, 9);
  assert.ok(conventional.every((probe) => probe.status === 404));
  assert.equal(row.handler.state, "strict");
  assert.equal(row.handler.manifestOnly, true);
  assert.equal(row.handler.handlerBroken, true);
});

test("a manifest-advertised 200 is a sample answer, and the nine are still tried", async () => {
  const calls = [];
  const fetchImpl = stubFetch(
    {
      "/.well-known/x402": [200, MANIFEST],
      "/api/v1/sandbox/exec": [200, "ok"],
      "/paid/route": [402, "{}"],
      "/": [200, "root"],
    },
    calls,
  );
  const row = await probeHost({ host: "healthy.example", paidPath: "/paid/route" }, { fetchImpl, timeoutMs: 1000 });
  assert.equal(row.handler.state, "sample-answers");
  assert.equal(row.handler.handlerBroken, false);
  assert.equal(calls.filter((path) => ["/try", "/api/try", "/demo"].includes(path)).length, 3);
});

test("a broken sample with no 402 paid route is not handler-broken", () => {
  const row = classifyHandler({
    host: "no-challenge.example",
    paid: 502,
    probes: [{ path: "/api/sample", status: 410, source: "manifest" }],
    control: 404,
    root: 200,
  });
  assert.equal(row.state, "no-challenge");
  assert.equal(row.handlerBroken, false);
});

test("the manifest cap is four and the nine fallback never repeats a manifest path", () => {
  const plan = orderProbes({ candidates: ["/try", "/a/sample", "/b/demo", "/c/free", "/d/trial"] });
  assert.deepEqual(plan.manifest, ["/try", "/a/sample", "/b/demo", "/c/free"]);
  assert.equal(plan.conventional.includes("/try"), false);
  assert.equal(plan.conventional.length, 8);
});

test("the reader reads openapi path keys and trims prose punctuation", () => {
  assert.deepEqual(candidatesFromManifest("openapi", JSON.stringify({ openapi: "3.1.0", paths: { "/paid/x": {}, "/api/try": {} } })), [
    "/api/try",
  ]);
  assert.deepEqual(candidatesFromManifest("llms", "See /api/try/status. Then [demo](https://h.example/demo/a)."), [
    "/api/try/status",
    "/demo/a",
  ]);
  assert.deepEqual(candidatesFromManifest("manifest", JSON.stringify({ resources: ["https://h.example/try", "/x/sandbox/y"] })), [
    "/try",
    "/x/sandbox/y",
  ]);
});

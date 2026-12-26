import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ORIGIN_UNVERIFIED,
  deriveX402helperApps,
  driftPolicyText,
  manifestDrift,
  parseAppPrefix,
  prefixHostViolations,
  routeRow,
  routeSource,
  validateX402helperArtifacts,
} from "./lib/x402helper-apps.mjs";
import { evaluateX402helper } from "./check-x402helper-apps.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fixtureManifest() {
  const resource = (path, method = "GET", amount = "0.001") => ({
    resource: path,
    method,
    summary: `summary ${path}`,
    price: { mode: "fixed", currency: "USD", amount },
    accepts: [{ scheme: "exact", network: "eip155:8453", payTo: "0x0000000000000000000000000000000000000001" }],
  });
  return {
    x402Version: 2,
    generatedAt: "2026-12-20T19:45:33.277Z",
    manifestUrl: "/.well-known/x402.json",
    servers: [{ url: "https://nginx402.com" }, { url: "https://x402helper.xyz" }],
    resources: [
      resource("/aaaaaa/report"),
      resource("/bbbbbb/report", "POST", "0.002"),
      resource("/cccccc/"),
      resource("/dddddd/"),
      resource("/eeeeee/unique"),
      resource("/ffffff/a"),
      resource("/ffffff/b"),
      resource("/test-billing"),
      resource("/rtc", "POST"),
    ],
  };
}

test("a prefix is an app, not a host: extraction and source labels use the prefix", () => {
  assert.deepEqual(parseAppPrefix("/c8715d/scan"), { prefix: "c8715d", suffix: "scan", path: "/c8715d/scan" });
  assert.equal(parseAppPrefix("/test-billing"), null);
  assert.equal(parseAppPrefix("/getmyhistory/download"), null);
  assert.deepEqual(parseAppPrefix("/123456/"), { prefix: "123456", suffix: "", path: "/123456/" });
  assert.equal(routeSource("c8715d"), "x402helper app c8715d");
});

test("derive reads prefixes, plain routes and duplicate route sets from the manifest", () => {
  const { summary, routes } = deriveX402helperApps(fixtureManifest(), { bytes: 1234, sha256: "a".repeat(64) });
  assert.equal(summary.source.generatedAt, "2026-12-20T19:45:33.277Z");
  assert.deepEqual(summary.source.servers, ["https://nginx402.com", "https://x402helper.xyz"]);
  assert.equal(summary.source.perAppHost, null);
  assert.equal(summary.originStatus, ORIGIN_UNVERIFIED);
  assert.equal(summary.totals.resources, 9);
  assert.equal(summary.totals.prefixedRoutes, 7);
  assert.equal(summary.totals.plainRoutes, 2);
  assert.equal(summary.totals.appPrefixes, 6);
  assert.equal(summary.totals.singleRoutePrefixes, 5);
  assert.equal(summary.totals.distinctRouteSets, 4);
  assert.equal(summary.totals.sharedRouteSets, 2);
  assert.equal(summary.totals.duplicatePrefixes, 4);
  assert.deepEqual(summary.duplicateSets.map((set) => [set.prefixCount, set.routeCount]), [
    [2, 1],
    [2, 1],
  ]);

  const a = summary.prefixes.find((entry) => entry.prefix === "aaaaaa");
  const b = summary.prefixes.find((entry) => entry.prefix === "bbbbbb");
  const e = summary.prefixes.find((entry) => entry.prefix === "eeeeee");
  assert.equal(a.duplicate, true);
  assert.deepEqual(a.duplicateWith, ["bbbbbb"]);
  assert.equal(b.duplicate, true);
  assert.equal(a.routeSetId, b.routeSetId);
  assert.equal(e.duplicate, false);
  assert.deepEqual(e.duplicateWith, []);
  assert.equal(summary.plainRoutes.length, 2);
  assert.equal(summary.plainRoutes[0].originStatus, ORIGIN_UNVERIFIED);

  const row = routeRow("aaaaaa", routes.routesByPrefix.aaaaaa[0], a);
  assert.equal(row.prefix, "aaaaaa");
  assert.equal(row.path, "/aaaaaa/report");
  assert.equal(row.source, "x402helper app aaaaaa");
  assert.equal(row.originStatus, "origin unverified");
  assert.equal(row.duplicate, true);
  assert.deepEqual(validateX402helperArtifacts({ summary, routes }), []);
});

test("the guard fails when a prefix is counted as a host in the listing or census", () => {
  const prefixes = ["aaaaaa", "bbbbbb"];
  assert.deepEqual(prefixHostViolations(prefixes, { listingHosts: ["x402helper.xyz"], censusHosts: ["nginx402.com"] }), []);
  assert.match(
    prefixHostViolations(prefixes, { listingHosts: ["aaaaaa"], censusHosts: [] })[0],
    /listing counts x402helper prefix aaaaaa as a host/,
  );
  assert.match(
    prefixHostViolations(prefixes, { listingHosts: [], censusHosts: ["bbbbbb"] })[0],
    /census counts x402helper prefix bbbbbb as a host/,
  );
  assert.match(prefixHostViolations(["a.b"], {})[0], /looks like a host/);
});

test("the guard refuses a lost duplicate flag, a vanished generatedAt, or a missing route source", () => {
  const { summary, routes } = deriveX402helperApps(fixtureManifest(), { bytes: 1234, sha256: "a".repeat(64) });
  const pageSource =
    'manifest generatedAt {source.generatedAt} row.source row.originStatus duplicate route set';
  const libSource = 'ORIGIN_UNVERIFIED = "origin unverified"\nAPP_SOURCE_PREFIX = "x402helper app "';

  const lostDuplicate = structuredClone(summary);
  lostDuplicate.prefixes.find((entry) => entry.prefix === "aaaaaa").duplicate = false;
  assert.ok(validateX402helperArtifacts({ summary: lostDuplicate, routes }).some((p) => /not flagged duplicate/.test(p)));

  const noDate = structuredClone(summary);
  noDate.source.generatedAt = "";
  assert.ok(validateX402helperArtifacts({ summary: noDate, routes }).some((p) => /generatedAt/.test(p)));

  const hostPrefix = structuredClone(summary);
  hostPrefix.prefixes[0].prefix = "host.example";
  assert.ok(validateX402helperArtifacts({ summary: hostPrefix, routes }).some((p) => /not an app prefix/.test(p)));

  const badSource = structuredClone(routes);
  badSource.routesByPrefix.aaaaaa[0][0] = "/leading-slash";
  assert.ok(validateX402helperArtifacts({ summary, routes: badSource }).some((p) => /unexpected shape/.test(p)));

  const listingViolation = evaluateX402helper({
    summary,
    routes,
    listingHosts: ["aaaaaa"],
    censusHosts: [],
    pageSource,
    libSource,
  });
  assert.ok(listingViolation.some((p) => /listing counts x402helper prefix aaaaaa/.test(p)));

  const pageGap = evaluateX402helper({ summary, routes, listingHosts: ["x402helper.xyz"], censusHosts: [], pageSource: "nothing", libSource });
  assert.ok(pageGap.some((p) => /generatedAt/.test(p)));
});

test("the committed x402helper atlas matches the 2026-12-20 manifest snapshot", () => {
  const summary = JSON.parse(readFileSync(join(ROOT, "apps/console/data/x402helper-apps.generated.json"), "utf8"));
  const routes = JSON.parse(readFileSync(join(ROOT, "apps/console/data/x402helper-app-routes.generated.json"), "utf8"));
  assert.equal(summary.source.generatedAt, "2026-12-20T19:45:33.277Z");
  assert.deepEqual(summary.source.servers, ["https://nginx402.com", "https://x402helper.xyz"]);
  assert.equal(summary.source.perAppHost, null);
  assert.equal(summary.totals.resources, 36094);
  assert.equal(summary.totals.prefixedRoutes, 36082);
  assert.equal(summary.totals.appPrefixes, 1949);
  assert.equal(summary.totals.plainRoutes, 12);
  assert.equal(summary.totals.singleRoutePrefixes, 485);
  assert.equal(summary.totals.distinctRouteSets, 1602);
  assert.equal(summary.totals.sharedRouteSets, 257);
  assert.equal(summary.totals.duplicatePrefixes, 604);
  assert.equal(summary.totals.top10Routes, 9861);
  assert.equal(summary.totals.top100Routes, 21582);
  assert.deepEqual(validateX402helperArtifacts({ summary, routes }), []);
  const route = routeRow("c8715d", routes.routesByPrefix.c8715d[0], summary.prefixes.find((entry) => entry.prefix === "c8715d"));
  assert.equal(route.source, "x402helper app c8715d");
  assert.equal(route.originStatus, "origin unverified");
  assert.equal(routes.sourceFormat, "x402helper app <prefix>");
});

test("the drift policy fails a stale generatedAt or sha and a count beyond its stated share", () => {
  const committed = { generatedAt: "2026-12-20T19:45:33.277Z", resources: 36094, sha256: "a".repeat(64) };
  assert.deepEqual(manifestDrift(committed, { ...committed }), []);
  // the count share is 1% of 36,094 = 360: a rebuild that adds 360 resources is inside, 361 is outside
  assert.deepEqual(manifestDrift(committed, { ...committed, resources: 36094 + 360 }), []);
  assert.match(manifestDrift(committed, { ...committed, resources: 36094 + 361 }).join("\n"), /resource count drifted/);
  assert.match(
    manifestDrift(committed, { ...committed, generatedAt: "2026-11-25T16:59:52.095Z" }).join("\n"),
    /generatedAt drifted/,
  );
  assert.match(manifestDrift(committed, { ...committed, sha256: "b".repeat(64) }).join("\n"), /sha256 drifted/);
  assert.match(driftPolicyText(), /generatedAt exact · sha256 exact · resource count within 1%/);
});

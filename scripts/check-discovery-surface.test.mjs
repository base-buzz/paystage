#!/usr/bin/env node
/**
 * Negative fixture for `check-discovery-surface.mjs` (#2043).
 *
 * A guard that cannot fail is a guard nobody should trust. Each test serves a believable surface and
 * then breaks exactly one thing, asserting the failure names the host and the path:
 *
 *   - a host drops one of the seven files (404) -> red;
 *   - a host answers a file with a redirect somewhere else -> red;
 *   - `/.well-known/x402` differs between hosts -> red;
 *   - `/.well-known/mcp.json` is a different document -> red;
 *   - the API manifest stops naming the apex as canonical, or its tool list drifts -> red;
 *   - a guessed path answers 200, or 301 to a 200 -> red.
 *
 *   node --test scripts/check-discovery-surface.test.mjs
 *
 * No network: `evaluateDiscoverySurface` takes the fetch implementation.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  APEX_MANIFEST,
  GUESSED_PATHS,
  HOSTS,
  SURFACE_FILES,
  evaluateDiscoverySurface,
} from "./check-discovery-surface.mjs";

const [API, APEX] = HOSTS;

const TOOLS = ["evaluate_mcp_payment", "verify_receipt"];

/** The healthy surface, as bodies. Strings for text files, objects for JSON ones. */
function healthy() {
  const file = {
    "/.well-known/x402": { version: 2, resources: ["https://api.paystage.xyz/v1/evaluate_mcp_payment"] },
    "/openapi.json": { openapi: "3.1.0", info: { title: "PayStage" }, paths: {} },
    "/.well-known/mcp.json": {
      $schema: "https://static.modelcontextprotocol.io/schemas/mcp-server-card.schema.json",
      name: "io.github.base-buzz/x402-payment-safety",
      title: "PayStage \u2014 x402 payment safety",
      transports: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }],
    },
    "/.well-known/paystage.json": { name: "PayStage", canonical: APEX_MANIFEST, tools: TOOLS.map((name) => ({ name })), tool_count: TOOLS.length },
    "/.well-known/agent-registration.json": { schema: "agent-registration/1", name: "PayStage", url: "https://api.paystage.xyz" },
    "/llms.txt": "# PayStage API\n",
    "/sitemap.xml": '<?xml version="1.0"?><urlset></urlset>',
  };
  const apexManifest = { name: "PayStage", tools: TOOLS.map((name) => ({ name })), packages: [] };
  return {
    [`${API.host}${"/.well-known/paystage.json"}`]: file["/.well-known/paystage.json"],
    [`${APEX.host}${"/.well-known/paystage.json"}`]: apexManifest,
    ...Object.fromEntries(HOSTS.flatMap((host) => SURFACE_FILES.map((path) => [`${host.base}${path}`, file[path]]))),
  };
}

/**
 * A fetch over the map: a miss is a 404, like the real hosts. `overrides` replace one URL's answer with
 * `{ status, location, body, finalUrl }`.
 */
function fakeFetch(routes, overrides = {}) {
  return async (url, init = {}) => {
    const override = overrides[url];
    if (override) {
      const body = override.body === undefined ? "" : typeof override.body === "string" ? override.body : JSON.stringify(override.body);
      const headers = new Headers({ "content-type": "application/json" });
      if (override.location) headers.set("location", override.location);
      const status = override.status ?? 200;
      // A manual redirect is not followed; a followed one lands on the location.
      if (status >= 300 && status < 400 && override.location && init.redirect === "follow") {
        const target = new URL(override.location, url).href;
        const landed = routes[target];
        // A followed redirect lands where the location says: a missing target is a 404, like the hosts.
        if (landed === undefined) return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
        const landedBody = typeof landed === "string" ? landed : JSON.stringify(landed);
        return new Response(landedBody, { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(body, { status, headers });
    }
    const route = routes[url];
    if (route === undefined) return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
    const body = typeof route === "string" ? route : JSON.stringify(route);
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
}

const failing = (problems, pattern) => problems.some((problem) => pattern.test(problem));

test("the healthy surface passes every assertion", async () => {
  const { assertions, problems } = await evaluateDiscoverySurface(fakeFetch(healthy()));
  assert.deepEqual(problems, []);
  assert.equal(assertions.length, SURFACE_FILES.length * HOSTS.length + 4 + GUESSED_PATHS.length * HOSTS.length);
});

test("a host that drops one of the seven is red, naming the host and the path", async () => {
  const routes = healthy();
  delete routes[`${APEX.base}/llms.txt`];
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /paystage\.xyz \/llms\.txt: HTTP 404/), problems.join("\n"));
});

test("a file that only redirects is not counted as served", async () => {
  const url = `${API.base}/sitemap.xml`;
  const { problems } = await evaluateDiscoverySurface(
    fakeFetch(healthy(), { [url]: { status: 301, location: "https://elsewhere.example/sitemap.xml" } }),
  );
  // Followed to another host, where it is not a file: the assertion is that it is not counted as served.
  assert.ok(failing(problems, /api\.paystage\.xyz \/sitemap\.xml: HTTP 404/), problems.join("\n"));
});

test("x402 differing between the hosts is red", async () => {
  const routes = healthy();
  routes[`${APEX.base}/.well-known/x402`] = { version: 2, resources: ["https://paystage.xyz/v1/other"] };
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /\/\.well-known\/x402 byte-identical/), problems.join("\n"));
});

test("openapi.json differing between the hosts is red", async () => {
  const routes = healthy();
  routes[`${API.base}/openapi.json`] = { openapi: "3.1.0", paths: { "/v1/extra": {} } };
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /\/openapi\.json byte-identical/), problems.join("\n"));
});

test("an mcp.json that is a different document is red", async () => {
  const routes = healthy();
  routes[`${API.base}/.well-known/mcp.json`] = {
    ...routes[`${API.base}/.well-known/mcp.json`],
    transports: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }, { type: "stdio" }],
  };
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /mcp\.json same card as the apex/), problems.join("\n"));
});

test("an API manifest that stops naming the apex as canonical is red", async () => {
  const routes = healthy();
  const manifest = { ...routes[`${API.base}/.well-known/paystage.json`] };
  delete manifest.canonical;
  routes[`${API.base}/.well-known/paystage.json`] = manifest;
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /names the apex as canonical: canonical is undefined/), problems.join("\n"));
});

test("an API manifest whose tool list drifts from the apex is red", async () => {
  const routes = healthy();
  routes[`${API.base}/.well-known/paystage.json`] = {
    ...routes[`${API.base}/.well-known/paystage.json`],
    tools: [{ name: TOOLS[0] }],
    tool_count: 1,
  };
  const { problems } = await evaluateDiscoverySurface(fakeFetch(routes));
  assert.ok(failing(problems, /names the apex as canonical: api tools evaluate_mcp_payment vs apex/), problems.join("\n"));
});

test("a guessed path that answers 200 is red", async () => {
  const url = `${APEX.base}/.well-known/agent.json`;
  const { problems } = await evaluateDiscoverySurface(fakeFetch(healthy(), { [url]: { status: 200, body: { name: "stub" } } }));
  assert.ok(failing(problems, /paystage\.xyz \/\.well-known\/agent\.json is not a surface: HTTP 200/), problems.join("\n"));
});

test("a guessed path that redirects to a real file is red too", async () => {
  const url = `${API.base}/x402.json`;
  const { problems } = await evaluateDiscoverySurface(
    fakeFetch(healthy(), { [url]: { status: 301, location: `${API.base}/.well-known/x402` } }),
  );
  assert.ok(failing(problems, /api\.paystage\.xyz \/x402\.json is not a surface: HTTP 301 ->/), problems.join("\n"));
});

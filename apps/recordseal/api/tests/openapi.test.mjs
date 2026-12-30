import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { call, json, makeEnv } from "./helpers/env.mjs";

const REQUIRED_ROUTES = [
  ["/health", "get"],
  ["/v1/keys/trial", "post"],
  ["/v1/query/entity", "post"],
  ["/v1/keys/me", "get"],
  ["/v1/catalog", "get"],
];

const IMPLEMENTED_ROUTES = [
  ["/health", "get"],
  ["/openapi.json", null], // the spec itself is described below, not a path in it
  ["/.well-known/recordseal-receipt-key.json", "get"],
  ["/v1/keys/trial", "post"],
  ["/v1/query/entity", "post"],
  ["/v1/credits/balance", "get"],
  ["/v1/credits/checkout", "post"],
  ["/v1/credits/webhook", "post"],
];

test("GET /openapi.json serves a parseable OpenAPI 3 spec listing the required routes", async () => {
  const response = await call(makeEnv(), "/openapi.json");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.match(response.headers.get("cache-control"), /public/);

  const spec = await json(response);
  assert.equal(typeof spec, "object");
  assert.equal(spec.openapi.startsWith("3."), true);
  assert.equal(typeof spec.info.title, "string");
  assert.equal(typeof spec.info.version, "string");
  assert.ok(Array.isArray(spec.servers) && spec.servers.length > 0);

  for (const [path, method] of REQUIRED_ROUTES) {
    const operation = spec.paths?.[path]?.[method];
    assert.ok(operation, `${method.toUpperCase()} ${path} must be in the spec`);
    assert.equal(typeof operation.operationId, "string");
    assert.ok(operation.responses && Object.keys(operation.responses).length > 0, `${path} needs responses`);
  }
});

test("every implemented Worker route is documented, and planned routes are marked planned", async () => {
  const spec = await json(await call(makeEnv(), "/openapi.json"));

  for (const [path, method] of IMPLEMENTED_ROUTES) {
    if (method === null) continue;
    assert.ok(spec.paths?.[path]?.[method], `${method.toUpperCase()} ${path} should be documented`);
    assert.notEqual(spec.paths[path][method]["x-recordseal-status"], "planned", `${path} is served, not planned`);
  }

  // /v1/keys/me and /v1/catalog are in the contract but not served yet: the spec says so.
  for (const path of ["/v1/keys/me", "/v1/catalog"]) {
    assert.equal(spec.paths[path].get["x-recordseal-status"], "planned");
    assert.match(spec.paths[path].get.description, /not served/i);
  }

  assert.equal(spec.paths["/v1/keys/trial"].post.security, undefined, "trial issuance is unauthenticated");
  for (const path of ["/v1/query/entity", "/v1/credits/balance", "/v1/credits/checkout", "/v1/keys/me"]) {
    assert.ok(spec.paths[path].post?.security || spec.paths[path].get?.security, `${path} should declare auth`);
  }
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, "bearer");
});

test("POST /openapi.json is 405 with Allow: GET", async () => {
  const response = await call(makeEnv(), "/openapi.json", { method: "POST" });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
  assert.equal((await json(response)).error.code, "method_not_allowed");
});

test("llms.txt documents POST /v1/keys/trial, the key flow and the OpenAPI spec", () => {
  const llms = readFileSync(new URL("../../landing/llms.txt", import.meta.url), "utf8");
  assert.match(llms, /POST \/v1\/keys\/trial/);
  assert.match(llms, /50 credits/);
  assert.match(llms, /Authorization: Bearer <api_key>/);
  assert.match(llms, /api_key/);
  assert.match(llms, /GET \/v1\/credits\/balance/);
  assert.match(llms, /POST \/v1\/credits\/checkout/);
  assert.match(llms, /\/openapi\.json/);
  // The planned routes are named as planned, not advertised as served.
  assert.match(llms, /Planned but not yet served: `GET \/v1\/keys\/me` \(key status and revocation\) and `GET \/v1\/catalog`/);
  assert.match(llms, /x-recordseal-status: planned/);
});

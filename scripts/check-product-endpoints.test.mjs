#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-product-endpoints.mjs` (#1376).
 *
 * A guard that has only ever passed is an assumption. Each case takes the real snapshot/fixture/sources,
 * breaks exactly one promised property, and asserts the guard notices.
 *
 *   node --test scripts/check-product-endpoints.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateProductEndpoints } from "./check-product-endpoints.mjs";
import { classifyEndpoint } from "./lib/product-endpoints.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = JSON.parse(readFileSync(join(ROOT, "apps/console/data/product-endpoints.generated.json"), "utf8"));
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/product-endpoints/sample.json"), "utf8"));
const VIEW = readFileSync(join(ROOT, "apps/console/src/components/board-site/ProductEndpointView.tsx"), "utf8");
const PAGE = readFileSync(join(ROOT, "apps/console/src/app/board-site/endpoints/page.tsx"), "utf8");
const LIB = readFileSync(join(ROOT, "apps/console/src/lib/product-endpoints.ts"), "utf8");

const clone = (value) => JSON.parse(JSON.stringify(value));
const baseline = () => ({ snapshot: clone(SNAPSHOT), fixture: clone(FIXTURE), viewSource: VIEW, pageSource: PAGE, libSource: LIB });
const problems = (input) => evaluateProductEndpoints(input);

test("the committed product/endpoint snapshot passes the guard", () => {
  assert.deepEqual(problems(baseline()), []);
});

test("a 404 path labelled free is caught", () => {
  const broken = baseline();
  const product = broken.snapshot.products.find((candidate) => candidate.name === "agentid");
  const endpoint = product.endpoints.find((candidate) => candidate.status === 404);
  endpoint.kind = "free";
  product.freeEndpointCount += 1;
  product.missingEndpointCount -= 1;
  assert.match(problems(broken).join("\n"), /answered 404 and was labelled free/);
});

test("a 200 endpoint labelled missing is caught", () => {
  const broken = baseline();
  const product = broken.snapshot.products.find((candidate) => candidate.name === "fleetdata");
  const endpoint = product.endpoints.find((candidate) => candidate.status === 200);
  endpoint.kind = "missing";
  assert.match(problems(broken).join("\n"), /stored as missing but status 200 classifies as free/);
});

test("a free endpoint counted as paid is caught", () => {
  const broken = baseline();
  const product = broken.snapshot.products.find((candidate) => candidate.name === "fleetdata");
  product.paidEndpointCount += 1;
  assert.match(problems(broken).join("\n"), /fleetdata paidEndpointCount is 3, expected 2/);
});

test("a free endpoint that carries a price is caught", () => {
  const broken = baseline();
  const product = broken.snapshot.products.find((candidate) => candidate.name === "evmrpc");
  const endpoint = product.endpoints.find((candidate) => candidate.status === 200);
  endpoint.amountMicroUsd = 5000;
  assert.match(problems(broken).join("\n"), /is free but carries a price/);
});

test("the fixture classifier keeps 200, 402 and 404 apart", () => {
  const endpoints = FIXTURE.products[0].endpoints;
  assert.equal(classifyEndpoint(endpoints.find((endpoint) => endpoint.status === 200)), "free");
  assert.equal(classifyEndpoint(endpoints.find((endpoint) => endpoint.status === 402)), "paid");
  assert.equal(classifyEndpoint(endpoints.find((endpoint) => endpoint.status === 404)), "missing");
  assert.equal(classifyEndpoint(endpoints.find((endpoint) => endpoint.status === 500)), "other");
});

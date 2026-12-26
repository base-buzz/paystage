#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-fleet-sellers.mjs` (#1351).
 *
 * Each case breaks exactly one promised property on a clone of the real snapshot and asserts the guard notices:
 * a host count folded from products, a gateway product called a host, an undated list, a missing unit statement,
 * a page that compares APIs to hosts without saying they are different units, an undated expansion, a stale
 * model count, and a parameterised template that gets expanded.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateFleetSellers } from "./check-fleet-sellers.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const snapshot = JSON.parse(readFileSync(`${ROOT}apps/console/data/fleet-sellers.generated.json`, "utf8"));
const componentSource = readFileSync(`${ROOT}apps/console/src/components/board-site/FleetSellerCard.tsx`, "utf8");
const pageSource = readFileSync(`${ROOT}apps/console/src/app/board-site/seller/[address]/page.tsx`, "utf8");
const libSource = readFileSync(`${ROOT}apps/console/src/lib/fleet-sellers.ts`, "utf8");
const methodSource = readFileSync(`${ROOT}apps/console/src/app/board-site/method/page.tsx`, "utf8");
const expansion = JSON.parse(readFileSync(`${ROOT}apps/console/src/lib/fleet-endpoint-expansion.generated.json`, "utf8"));

const fresh = () => structuredClone(snapshot);
const freshExpansion = () => structuredClone(expansion);
const evaluate = (overrides = {}) =>
  evaluateFleetSellers({ snapshot: fresh(), pageSource, componentSource, libSource, methodSource, expansion: freshExpansion(), siteSources: {}, ...overrides });

test("the real fleet snapshot and seller card pass the guard", () => {
  assert.deepEqual(evaluate(), []);
});

test("the guard notices when a product is counted as a host", () => {
  const broken = fresh();
  broken.fleets[0].census.hosts = broken.fleets[0].fleetClaim.products;
  assert.match(evaluate({ snapshot: broken }).join("\n"), /census hosts is 364, expected 476/);
});

test("the guard notices when a gateway product is described as its own host", () => {
  const broken = fresh();
  const product = broken.fleets[0].products.find((row) => row.servedAs === "gateway-path");
  product.host = `${product.name}.kopachelli.workers.dev`;
  assert.match(evaluate({ snapshot: broken }).join("\n"), /gateway product .* is not on the gateway host/);
});

test("the guard notices a missing date on either list", () => {
  const broken = fresh();
  delete broken.fleets[0].census.measuredOn;
  assert.match(evaluate({ snapshot: broken }).join("\n"), /census measuredOn is not an ISO date/);
});

test("the guard notices when the card drops the different-units statement", () => {
  const broken = componentSource.replace(/different units/gi, "counts");
  assert.match(evaluate({ componentSource: broken }).join("\n"), /does not say products and hosts are different units/);
});

test("the guard notices when a page compares APIs and hosts without naming the units", () => {
  const siteSources = {
    "apps/console/src/app/board-site/about/page.tsx": "<p>476 APIs sit on 364 hosts.</p>",
  };
  assert.match(evaluate({ siteSources }).join("\n"), /mentions APIs and hosts without saying they are different units/);
  const safe = {
    "apps/console/src/app/board-site/about/page.tsx": "<p>476 products on 364 hosts — products and hosts are different units.</p>",
  };
  assert.deepEqual(evaluate({ siteSources: safe }), []);
});

test("the guard notices an expansion printed without a date", () => {
  const broken = freshExpansion();
  delete broken.measuredOn;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /expansion is printed without a date/);
});

test("the guard notices an expansion printed against a stale model count", () => {
  const broken = freshExpansion();
  broken.modelCounts.llmmodels = 456;
  const rule = broken.expansion.rules.find((entry) => entry.product === "llmmodels");
  rule.modelCount = 456;
  rule.concretePaths = 456;
  broken.expansion.expansionPaths = 18 + 456 + 20 + 140;
  broken.expansion.concretePaths = broken.expansion.linesCountedOnce + broken.expansion.expansionPaths;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /stale llmmodels model count 456 on 2026-12-18/);
  assert.match(problems, /llmmodels expands to 456 concrete paths, expected 457/);
});

test("the guard notices a parameterised template that is expanded", () => {
  const broken = freshExpansion();
  const example = broken.expansion.parameterisedExamples.find((entry) => entry.line === "GET /v1/session/{sid}");
  example.concretePaths = 2;
  example.expanded = true;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /\/v1\/session\/\{sid\} is expanded to 2 concrete paths/);
});

test("the guard notices when the card drops the documented endpoint lines label", () => {
  const broken = componentSource.replace(/documented endpoint lines/gi, "endpoints");
  const problems = evaluate({ componentSource: broken }).join("\n");
  assert.match(problems, /documented endpoint lines/);
});

test("the guard notices when a page says 2,144 endpoints or 1,513 addressable paths", () => {
  const siteSources = {
    "apps/console/src/app/board-site/about/page.tsx": "<p>2,144 endpoints on 1,513 addressable paths.</p>",
  };
  const problems = evaluate({ siteSources }).join("\n");
  assert.match(problems, /forbidden reading/);
});

// #1625 — the 617 per-model routes carry the live 402 probe, not the /v1/models list price.

test("the guard notices a per-model route with no 402 probe date or amount", () => {
  const broken = freshExpansion();
  delete broken.modelRoutes[0].probeDate;
  broken.modelRoutes[1].amountUsdc = 0;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /carries no 402 probe date/);
  assert.match(problems, /carries no live 402 amount/);
});

test("the guard notices a route that did not answer 402", () => {
  const broken = freshExpansion();
  broken.modelRoutes[0].probeStatus = 200;
  assert.match(evaluate({ expansion: broken }).join("\n"), /was not probed 402 \(status 200\)/);
});

test("the guard fails when the board renders the list price where the live 402 amount differs", () => {
  const differing = freshExpansion().modelRoutes.find((route) => route.amountDiffers);
  assert.ok(differing, "the snapshot has at least one differing route");
  const broken = componentSource.replace(
    "<strong>{price.amount}</strong>",
    "<strong>{route.listedPriceUsdc}</strong>",
  );
  assert.notEqual(broken, componentSource);
  assert.match(evaluate({ componentSource: broken }).join("\n"), /reads listedPriceUsdc directly/);
});

test("the guard notices a differing route whose amount is not the 402 amount", () => {
  const broken = freshExpansion();
  const differing = broken.modelRoutes.find((route) => route.amountDiffers);
  differing.amountUsdc = differing.listedPriceUsdc;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /says priceMatchesList=false but its amounts 0\.162 vs 0\.162 disagree/);
});

test("the guard notices a fixture route whose 402 description names another model and is not marked", () => {
  const broken = freshExpansion();
  const route = broken.modelRoutes.find((entry) => !entry.descriptionMatchesRequest);
  route.descriptionMatchesRequest = true;
  route.misrouted = false;
  const problems = evaluate({ expansion: broken }).join("\n");
  assert.match(problems, /descriptionMatchesRequest=true disagrees with its 402 model/);
});

test("the guard notices a model count printed without its read time", () => {
  const broken = componentSource.replace(/expansion\.readAt/g, "expansion.measuredOn");
  assert.match(evaluate({ componentSource: broken }).join("\n"), /expansion\.readAt/);
});

test("the guard notices a misrouted count that disagrees with the route rows", () => {
  const broken = freshExpansion();
  broken.modelProbe.descriptionNamesAnotherModel = 0;
  assert.match(evaluate({ expansion: broken }).join("\n"), /modelProbe.descriptionNamesAnotherModel is 0, expected 20/);
});

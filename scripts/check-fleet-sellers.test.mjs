#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-fleet-sellers.mjs` (#1351).
 *
 * Each case breaks exactly one promised property on a clone of the real snapshot and asserts the guard notices:
 * a host count folded from products, a gateway product called a host, an undated list, a missing unit statement,
 * and a page that compares APIs to hosts without saying they are different units.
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

const fresh = () => structuredClone(snapshot);
const evaluate = (overrides = {}) =>
  evaluateFleetSellers({ snapshot: fresh(), pageSource, componentSource, libSource, siteSources: {}, ...overrides });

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

#!/usr/bin/env node
/**
 * Tests for the manifest `pricing` reader, the guard, and the published view (#1533, R508).
 *
 * The done-when is the fixture; these tests also prove the guard can fail, and pin the published
 * 7-of-342 (2 URL) line against the committed capture.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MANIFEST_PRICING_CAPTURE_SCHEMA,
  PRICING_ENTRY_CLASSES,
  PRICING_SHAPES,
  buildManifestPricing,
  classifyPricingEntry,
  inlinePriceMap,
  manifestRouteKeys,
  markdownPricingEntries,
  parsePriceAmount,
  parseRouteKey,
  priceFromPair,
  pricingShape,
  readManifestPricing,
} from "./lib/manifest-pricing.mjs";
import { evaluateManifestPricing, loadManifestPricingSite } from "./check-manifest-pricing.mjs";

const CAPTURE = JSON.parse(readFileSync(new URL("../data/manifest-pricing/2026-12-25.json", import.meta.url), "utf8"));
const VIEW = buildManifestPricing(CAPTURE);

const hostCapture = (name) => CAPTURE.hosts.find((host) => host.host === name);

test("the pricing field is read in three shapes", () => {
  assert.equal(pricingShape("https://a.example/pricing"), PRICING_SHAPES.URL);
  assert.equal(pricingShape({ a: 1 }), PRICING_SHAPES.OBJECT);
  assert.equal(pricingShape([{ amount: "0.02" }]), PRICING_SHAPES.ARRAY);
  assert.equal(pricingShape(undefined), null);
  assert.equal(pricingShape(42), null);
});

test("a route key parses its method, path, query and parenthetical variant", () => {
  assert.deepEqual(parseRouteKey("POST /v1/extract (js rendering needed)"), {
    rawKey: "POST /v1/extract (js rendering needed)",
    method: "POST",
    path: "/v1/extract",
    query: "",
    variant: "js rendering needed",
  });
  assert.deepEqual(parseRouteKey("GET /v1/usdc-hurdle?pool=0x…"), {
    rawKey: "GET /v1/usdc-hurdle?pool=0x…",
    method: "GET",
    path: "/v1/usdc-hurdle",
    query: "?pool=0x…",
    variant: null,
  });
  assert.equal(parseRouteKey("just a sentence"), null);
});

test("only a plain manifest route is counted; a variant is variant-only and an unknown entry is unlisted", () => {
  const keys = manifestRouteKeys([{ method: "POST", path: "/v1/extract" }]);
  const variant = classifyPricingEntry({ rawKey: "POST /v1/extract (js rendering needed)", raw: 0.04 }, keys);
  assert.equal(variant.classification, PRICING_ENTRY_CLASSES.VARIANT_ONLY);
  assert.equal(variant.countedAsRoute, false);
  const plain = classifyPricingEntry({ rawKey: "POST /v1/extract", raw: 0.02 }, keys);
  assert.equal(plain.classification, PRICING_ENTRY_CLASSES.MANIFEST_ROUTE);
  assert.equal(plain.countedAsRoute, true);
  const ghost = classifyPricingEntry({ rawKey: "POST /v1/ghost", raw: 0.5 }, keys);
  assert.equal(ghost.classification, PRICING_ENTRY_CLASSES.UNLISTED);
  assert.equal(ghost.countedAsRoute, false);
});

test("a price is a dollar amount, never a basis string, a bps or an ambiguous range", () => {
  assert.equal(parsePriceAmount(0.02), 0.02);
  assert.equal(parsePriceAmount("$0.05 USDC"), 0.05);
  assert.equal(parsePriceAmount("cost_plus"), null);
  assert.equal(parsePriceAmount("0.02 or 0.04"), null);
  assert.equal(priceFromPair("platform_fee_bps", 100), null);
  assert.equal(priceFromPair("min_charge_usd", 0.002), 0.002);
});

test("an inline object is a price map and an inline array is keyed by its non-price fields", () => {
  const object = inlinePriceMap({ new: "$0.05 USDC", basis: "cost_plus", platform_fee_bps: 100 });
  assert.deepEqual(object.priceMap, { new: 0.05 });
  const array = inlinePriceMap([{ rail: "x402", asset: "USDC", network: "base", amount: "0.02" }]);
  assert.deepEqual(array.priceMap, { "x402/USDC/base": 0.02 });
});

test("a markdown pricing file is read from its route code span and its $ amount", () => {
  const entries = markdownPricingEntries("# P\n\n- `GET /v1/a` — $0.02 per call.\n- `GET /free` is free.\n");
  assert.deepEqual(entries.map((entry) => [entry.rawKey, entry.raw]), [["GET /v1/a", 0.02]]);
});

test("the committed capture publishes 7 of 342 with 2 URL, 4 object and 1 array", () => {
  assert.equal(VIEW.summary.scanned, 342);
  assert.equal(VIEW.summary.withPricing, 7);
  assert.deepEqual(VIEW.summary.shapes, { url: 2, object: 4, array: 1 });
  assert.equal(VIEW.summary.variantOnlyEntries, 1);
  assert.equal(VIEW.summary.notPricingJson, true);
  assert.match(VIEW.summary.cohortLine, /^7 of 342 manifests carry a pricing field — 2 URL, 4 object, 1 array/);
});

test("a URL host shows its route count with the read date, and a variant is listed but never a route", () => {
  const scraper = readManifestPricing(hostCapture("scraper-production-6a87.up.railway.app"));
  assert.equal(scraper.shape, PRICING_SHAPES.URL);
  assert.match(scraper.display, /4 routes · 1 variant-only · read 2026-12-25/);
  const variant = scraper.entries.find((entry) => entry.rawKey.includes("js rendering needed"));
  assert.equal(variant.classification, PRICING_ENTRY_CLASSES.VARIANT_ONLY);
  assert.equal(variant.countedAsRoute, false);
  assert.equal(scraper.routes.includes("POST /v1/extract (js rendering needed)"), false);
  const zap = readManifestPricing(hostCapture("zap-usdc-hurdle.fly.dev"));
  assert.equal(zap.routeCount, 5);
  assert.match(zap.display, /5 routes · read 2026-12-25/);
});

test("an inline object or array host is a price map with no routes", () => {
  for (const host of VIEW.hosts.filter((entry) => entry.shape === PRICING_SHAPES.OBJECT || entry.shape === PRICING_SHAPES.ARRAY)) {
    assert.equal(host.routeCount, 0, `${host.host} counted routes from a price map`);
    assert.ok(host.priceMapEntries >= 1, `${host.host} has no price entry`);
    assert.match(host.display, /price map .* read 2026-12-25/);
  }
});

test("the capture's cohort is the discovery-200 host population, not a shorter list", () => {
  const snapshot = JSON.parse(readFileSync(new URL("../data/host-liveness/2026-12-16.json", import.meta.url), "utf8"));
  const discovery200 = snapshot.hosts.filter((host) => host.discoveryStatus === 200).map((host) => host.host).sort();
  assert.equal(CAPTURE.cohort.hosts.length, discovery200.length);
  assert.deepEqual([...CAPTURE.cohort.hosts].sort(), discovery200);
});

test("the guard passes on the committed site", () => {
  assert.deepEqual(evaluateManifestPricing(loadManifestPricingSite()), []);
});

test("the guard fails when a variant-only entry is counted as a route", () => {
  const site = loadManifestPricingSite();
  const scraper = site.generated.hosts.find((host) => host.host === "scraper-production-6a87.up.railway.app");
  const variant = scraper.entries.find((entry) => entry.classification === PRICING_ENTRY_CLASSES.VARIANT_ONLY);
  variant.countedAsRoute = true;
  assert.ok(evaluateManifestPricing(site).some((problem) => /counts the variant-only entry .* as a route/.test(problem)));
});

test("the guard fails when a published count is no longer the measured one", () => {
  const site = loadManifestPricingSite();
  site.capture.cohort.hosts = site.capture.cohort.hosts.slice(0, 300);
  assert.ok(evaluateManifestPricing(site).some((problem) => /published cohort is 300/.test(problem)));
});

test("the guard fails when the committed view drifts from the capture", () => {
  const site = loadManifestPricingSite();
  site.generated.summary.cohortLine = "7 of 342 manifests carry a pricing field";
  assert.ok(evaluateManifestPricing(site).some((problem) => /committed view disagrees with the capture/.test(problem)));
});

test("the capture keeps its schema", () => {
  assert.equal(CAPTURE.schema, MANIFEST_PRICING_CAPTURE_SCHEMA);
});

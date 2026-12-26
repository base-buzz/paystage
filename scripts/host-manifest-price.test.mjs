#!/usr/bin/env node
/**
 * Tests for the manifest-price read (#1532 / R507).
 *
 * The three shapes, the USD -> micro-USD mapping, the GET-or-POST method read and the agreement rule
 * (`priceAgrees` is measured, never assumed) are pinned here; the committed capture and the page are
 * checked by scripts/check-host-manifest-price.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MANIFEST_PRICE_SHAPES,
  agreementSentence,
  atomicToMicroUsd,
  compareManifestPrice,
  methodsOf,
  readManifestPriceShape,
  shapeLabel,
  summarizeManifestPrice,
  usdToMicroUsd,
} from "./lib/host-manifest-price.mjs";
import { extractManifestPrices } from "./lib/host-state.mjs";

const HOST = "h.example";

test("resources[].price_usd is read per resource, and a USD price maps to micro-USD by decimal arithmetic", () => {
  const read = readManifestPriceShape(
    {
      resources: [
        { resource: "https://h.example/founding", method: "GET", price_usd: 3000 },
        { resource: "https://h.example/mirror", method: "GET-or-POST", price_usd: 0.25 },
        { resource: "https://h.example/card", method: "GET-or-POST", price_usd: 0.33 },
      ],
    },
    { host: HOST },
  );
  assert.equal(read.shape, MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD);
  assert.deepEqual(
    read.resources.map((resource) => resource.manifestAmountMicroUsd),
    [3000000000, 250000, 330000],
  );
  assert.equal(read.resources[1].methodEither, true);
  assert.deepEqual(read.resources[1].methods, ["GET", "POST"]);
  assert.equal(read.resources[1].priceKey, "price_usd");
});

test("a top-level accepts[].amount is applied to every listed resource as atomic micro-USDC", () => {
  const read = readManifestPriceShape(
    { accepts: [{ amount: "8000", payTo: "0xabc" }], resources: ["https://h.example/latam", "/validate"] },
    { host: HOST },
  );
  assert.equal(read.shape, MANIFEST_PRICE_SHAPES.ACCEPTS_AMOUNT);
  assert.deepEqual(
    read.resources.map((resource) => resource.url),
    ["https://h.example/latam", "https://h.example/validate"],
  );
  assert.deepEqual(
    read.resources.map((resource) => resource.manifestAmountMicroUsd),
    [8000, 8000],
  );
  assert.equal(read.resources[0].priceKey, "accepts[0].amount");
});

test("a pricing URL is read from routes[].price, and a route the manifest omits is noted", () => {
  const manifest = { resources: ["https://h.example/v1/evaluate"], pricing: "https://h.example/pricing.json" };
  const read = readManifestPriceShape(manifest, {
    host: HOST,
    pricing: { routes: [{ path: "/v1/evaluate", price: "0.002" }, { path: "/v1/other", price: "1" }] },
  });
  assert.equal(read.shape, MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE);
  assert.equal(read.resources[0].manifestAmountMicroUsd, 2000);
  assert.equal(read.resources[0].priceKey, "routes[].price");
  assert.ok(read.notes.some((note) => note.includes("/v1/other") && note.includes("not listed")));
});

test("an unread pricing file is a note and never a price", () => {
  const read = readManifestPriceShape(
    { resources: ["https://h.example/v1/evaluate"], pricing: "https://h.example/pricing.json" },
    { host: HOST, pricing: null },
  );
  assert.equal(read.resources[0].manifestAmountMicroUsd, null);
  assert.ok(read.notes.some((note) => note.includes("not read")));
});

test("the USD mapping is exact and refuses what USDC cannot represent", () => {
  assert.equal(usdToMicroUsd(0.5), 500000);
  assert.equal(usdToMicroUsd(0.33), 330000);
  assert.equal(usdToMicroUsd("$1,000"), 1000000000);
  assert.equal(usdToMicroUsd("0.002"), 2000);
  assert.equal(usdToMicroUsd("0.0000001"), null, "seven decimals is not rounded into a price");
  assert.equal(usdToMicroUsd(0), null);
  assert.equal(usdToMicroUsd(-5), null);
  assert.equal(usdToMicroUsd("free"), null);
});

test("an atomic amount is digits only: a decimal is not atomic", () => {
  assert.equal(atomicToMicroUsd("2000"), 2000);
  assert.equal(atomicToMicroUsd(8000), 8000);
  assert.equal(atomicToMicroUsd("0.002"), null);
  assert.equal(atomicToMicroUsd("$0.002"), null);
  assert.equal(atomicToMicroUsd(null), null);
});

test("GET-or-POST is GET and POST; any other method stays one method", () => {
  assert.deepEqual(methodsOf("GET-or-POST"), { methods: ["GET", "POST"], methodEither: true, raw: "GET-or-POST" });
  assert.deepEqual(methodsOf("get or post").methods, ["GET", "POST"]);
  assert.deepEqual(methodsOf("GET|POST").methods, ["GET", "POST"]);
  assert.deepEqual(methodsOf("GET").methods, ["GET"]);
  assert.equal(methodsOf("GET").methodEither, false);
  assert.deepEqual(methodsOf(null).methods, []);
});

test("priceAgrees is true only when both prices exist and are equal", () => {
  assert.equal(compareManifestPrice(2000, 2000), true);
  assert.equal(compareManifestPrice(2000, 2001), false);
  assert.equal(compareManifestPrice(2000, null), null, "a missing 402 is not agreement");
  assert.equal(compareManifestPrice(null, 2000), null, "a missing manifest price is not agreement");
  assert.equal(compareManifestPrice(null, null), null);
});

test("the summary and the agreement sentence are derived from the rows", () => {
  const hosts = [
    {
      host: "a.example",
      manifestShape: "resources[].price_usd",
      resources: [
        { priceAgrees: true, methodEither: false },
        { priceAgrees: true, methodEither: true },
        { priceAgrees: null, methodEither: false },
      ],
    },
    {
      host: "b.example",
      manifestShape: "accepts[].amount",
      resources: [{ priceAgrees: false, methodEither: false }],
    },
  ];
  const summary = summarizeManifestPrice(hosts);
  assert.equal(summary.hosts, 2);
  assert.equal(summary.resources, 4);
  assert.equal(summary.measured, 3);
  assert.equal(summary.agree, 2);
  assert.equal(summary.disagree, 1);
  assert.equal(summary.unmeasured, 1);
  assert.equal(summary.eitherMethodResources, 1);
  assert.equal(summary.byShape["resources[].price_usd"].resources, 3);
  const sentence = agreementSentence({ readAt: "2026-12-25", hosts });
  assert.match(sentence, /2 of 3 measured resources agree with the 402 across 2 hosts \(read 2026-12-25\)/);
  assert.match(sentence, /a\.example resources\[\]\.price_usd 2\/2 \(1 unmeasured\)/);
  assert.match(sentence, /b\.example accepts\[\]\.amount 0\/1/);
  assert.match(sentence, /1 listed resource unmeasured/);
});

test("the atlas helper reads the same shapes as the lib", () => {
  const manifest = { resources: [{ resource: "https://h.example/a", price_usd: 0.5 }] };
  const read = extractManifestPrices(manifest, HOST);
  assert.equal(read.shape, MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD);
  assert.equal(read.resources[0].manifestAmountMicroUsd, 500000);
  assert.equal(shapeLabel(read.shape), "resources[].price_usd");
  assert.equal(shapeLabel(null), "no manifest price shape");
});

#!/usr/bin/env node
/**
 * Guard for the manifest-price read (#1532 / R507).
 *
 * The row's done-when is a reading rule, and this is the check that keeps it true:
 *
 *   - the three shapes are read from fixtures: `resources[].price_usd`, top-level `accepts[].amount`
 *     and a `pricing` URL whose file lists `routes[].price`;
 *   - a USD manifest price maps to micro-USD by decimal arithmetic (`0.33` → `330000`), and a value with
 *     more precision than USDC can represent is refused, not rounded;
 *   - `priceAgrees` is true only when both prices exist and are equal: a missing 402 is null, a
 *     mismatch is false, never agreement;
 *   - `GET-or-POST` reads as GET and POST, and any other method stays one method;
 *   - the committed capture names the shape per host, records `priceAgrees` per resource and publishes
 *     the 12-of-12 agreement with its date, re-derived from the rows rather than retyped;
 *   - the 402board page renders the shape and the agreement line.
 *
 *   node scripts/check-host-manifest-price.mjs
 *
 * Exit 0 every rule holds · 1 a rule broke · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURE = join(ROOT, "data/host-liveness/manifest-price-2026-12-25.json");
const PAGE = join(ROOT, "apps/console/src/app/board-site/liveness/page.tsx");
const VIEW = join(ROOT, "apps/console/src/lib/host-manifest-price.ts");

const problems = [];
const fail = (message) => problems.push(message);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/* 1. The three shapes, from fixtures. */
const usdFixture = {
  resources: [
    { resource: "https://h.example/a", method: "GET", price_usd: 0.5 },
    { resource: "https://h.example/b", method: "GET-or-POST", price_usd: 0.33 },
  ],
};
const acceptsFixture = {
  accepts: [{ amount: "8000" }],
  resources: ["https://h.example/latam", "https://h.example/validate"],
};
const pricingFixture = { resources: ["https://h.example/v1/evaluate"], pricing: "https://h.example/pricing.json" };
const pricingFile = { routes: [{ path: "/v1/evaluate", price: "0.002" }] };

const usdRead = readManifestPriceShape(usdFixture, { host: "h.example" });
if (usdRead.shape !== MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD) fail(`resources[].price_usd fixture read as ${shapeLabel(usdRead.shape)}`);
if (!same(usdRead.resources.map((r) => r.manifestAmountMicroUsd), [500000, 330000])) {
  fail(`resources[].price_usd mapped to ${JSON.stringify(usdRead.resources.map((r) => r.manifestAmountMicroUsd))}, expected [500000, 330000]`);
}
if (usdRead.resources[1].methodEither !== true) fail("a GET-or-POST resource is not marked methodEither");

const acceptsRead = readManifestPriceShape(acceptsFixture, { host: "h.example" });
if (acceptsRead.shape !== MANIFEST_PRICE_SHAPES.ACCEPTS_AMOUNT) fail(`accepts[] fixture read as ${shapeLabel(acceptsRead.shape)}`);
if (!same(acceptsRead.resources.map((r) => r.manifestAmountMicroUsd), [8000, 8000])) {
  fail("top-level accepts[].amount was not applied to every listed resource");
}

const pricingRead = readManifestPriceShape(pricingFixture, { host: "h.example", pricing: pricingFile });
if (pricingRead.shape !== MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE) fail(`pricing fixture read as ${shapeLabel(pricingRead.shape)}`);
if (!same(pricingRead.resources.map((r) => r.manifestAmountMicroUsd), [2000])) {
  fail(`pricing routes[].price mapped to ${JSON.stringify(pricingRead.resources.map((r) => r.manifestAmountMicroUsd))}, expected [2000]`);
}
const unreadPricing = readManifestPriceShape(pricingFixture, { host: "h.example", pricing: null });
if (!unreadPricing.notes.some((note) => note.includes("not read"))) fail("an unread pricing file is not noted");
if (unreadPricing.resources[0].manifestAmountMicroUsd !== null) fail("an unread pricing file produced a price");

/* 2. The mapping is decimal, and refuses over-precision. */
const mapping = [
  [0.5, 500000],
  [0.33, 330000],
  ["0.002", 2000],
  ["$1", 1000000],
  [3000, 3000000000],
  ["0.0000001", null],
  [0, null],
  [-1, null],
];
for (const [input, expected] of mapping) {
  const got = usdToMicroUsd(input);
  if (got !== expected) fail(`usdToMicroUsd(${JSON.stringify(input)}) = ${got}, expected ${expected}`);
}
if (atomicToMicroUsd("0.002") !== null) fail("a decimal was accepted as an atomic amount");
if (atomicToMicroUsd("2000") !== 2000) fail("an atomic amount was not read");

/* 3. Agreement is measured, never assumed. */
if (compareManifestPrice(2000, 2000) !== true) fail("equal prices are not agreement");
if (compareManifestPrice(2000, 2001) !== false) fail("a mismatch is not false");
if (compareManifestPrice(2000, null) !== null) fail("a missing 402 is not null");
if (compareManifestPrice(null, 2000) !== null) fail("a missing manifest price is not null");

/* 4. GET-or-POST is two methods. */
if (!same(methodsOf("GET-or-POST").methods, ["GET", "POST"])) fail("GET-or-POST is not GET and POST");
if (methodsOf("GET-or-POST").methodEither !== true) fail("GET-or-POST is not marked either");
if (!same(methodsOf("POST").methods, ["POST"])) fail("POST did not stay one method");
if (methodsOf(null).methods.length !== 0) fail("a missing method produced one");

/* The same read through the atlas helper, so the host-state entry point cannot drift from the lib. */
const atlasRead = extractManifestPrices(usdFixture, "h.example");
if (!same(atlasRead.resources.map((r) => r.manifestAmountMicroUsd), usdRead.resources.map((r) => r.manifestAmountMicroUsd))) {
  fail("extractManifestPrices disagrees with readManifestPriceShape");
}

/* 5. The committed capture: three shapes, priceAgrees per resource, the dated agreement. */
const capture = readJson(CAPTURE);
if (!capture || capture.schema !== "manifest-price-capture/1") {
  fail(`${CAPTURE} is missing or not a manifest-price-capture/1`);
} else {
  const hosts = Array.isArray(capture.hosts) ? capture.hosts : [];
  const shapes = new Set(hosts.map((host) => host.manifestShape));
  for (const shape of Object.values(MANIFEST_PRICE_SHAPES)) {
    if (!shapes.has(shape)) fail(`the capture has no host read through ${shape}`);
  }
  for (const host of hosts) {
    if (typeof host.readAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(host.readAt.slice(0, 10))) {
      fail(`${host.host} has no read date`);
    }
    for (const resource of host.resources ?? []) {
      if (!Object.prototype.hasOwnProperty.call(resource, "priceAgrees")) fail(`${host.host} ${resource.path} has no priceAgrees`);
      const expected = compareManifestPrice(resource.manifestAmountMicroUsd, resource.challengeAmountMicroUsd);
      if (resource.priceAgrees !== expected) fail(`${host.host} ${resource.path}: priceAgrees ${resource.priceAgrees} but the prices say ${expected}`);
    }
    const either = (host.resources ?? []).filter((resource) => resource.methodEither);
    for (const resource of either) {
      if (!same(resource.challenge?.methodsProbed, ["GET", "POST"])) fail(`${host.host} ${resource.path}: GET-or-POST was not probed with both methods`);
    }
  }
  const summary = summarizeManifestPrice(hosts);
  if (summary.agree !== 12 || summary.measured !== 12) {
    fail(`the capture measures ${summary.agree} of ${summary.measured} agreeing resources, expected 12 of 12`);
  }
  const sentence = agreementSentence(capture);
  if (!sentence.includes(`12 of 12 measured resources agree with the 402 across 3 hosts (read ${capture.readAt})`)) {
    fail(`the agreement sentence does not publish 12 of 12 with the date: ${sentence}`);
  }
  if (capture.agreementLine !== sentence) fail("the stored agreementLine disagrees with the one derived from the rows");
}

/* 6. The page renders the shape and the agreement line from the view, not a typed count. */
const pageSource = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";
if (pageSource === "") fail(`${PAGE} is missing`);
else {
  if (!pageSource.includes("MANIFEST_PRICE")) fail("the liveness page does not read the manifest-price view");
  if (!pageSource.includes("MANIFEST_PRICE_AGREEMENT")) fail("the liveness page does not print the derived agreement sentence");
  if (!pageSource.includes("data-manifest-price-shape")) fail("the liveness page does not name the shape on a row");
  if (!pageSource.includes("data-manifest-price-agrees")) fail("the liveness page does not record priceAgrees on a row");
}
const viewSource = existsSync(VIEW) ? readFileSync(VIEW, "utf8") : "";
if (!viewSource.includes("host-manifest-price.generated.json")) fail(`${VIEW} is missing or does not read the generated capture`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`host-manifest-price: ${problem}`);
  process.exit(1);
}
console.log(
  "host-manifest-price: ok — 3 shapes read, GET-or-POST is GET+POST, priceAgrees measured (never assumed), " +
    "and the committed capture publishes 12 of 12 with its date",
);

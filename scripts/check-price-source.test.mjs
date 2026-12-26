#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-price-source.mjs` (#1531).
 *
 * A guard that has only ever passed is an assumption. Each case below takes the real inputs, breaks
 * exactly one property the row promises, and asserts the guard notices. The baseline case runs too, so
 * an unreadable capture fails here first.
 *
 *   node --test scripts/check-price-source.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { evaluatePriceSource, loadPriceSourceSite } from "./check-price-source.mjs";

const site = loadPriceSourceSite();
const problems = (broken = site) => evaluatePriceSource(broken).problems;
const clone = (value) => JSON.parse(JSON.stringify(value));

test("the committed capture and page pass the guard", () => {
  assert.deepEqual(problems(), []);
});

test("a manifest-labelled host losing its resources is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  const host = broken.capture.hosts.find((entry) => entry.host === "maraventanoindex.com");
  host.manifest.resources = 0;
  host.manifest.hasResources = false;
  assert.match(problems(broken).join("\n"), /three no-mark hosts|maraventanoindex\.com/);
});

test("importtariffcalculator.com relabelled from a manifest is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  const host = broken.capture.hosts.find((entry) => entry.host === "importtariffcalculator.com");
  host.manifest.status = 200;
  host.manifest.resources = 2;
  host.manifest.present = true;
  assert.match(problems(broken).join("\n"), /importtariffcalculator\.com's manifest status|importtariffcalculator\.com's ladder step/);
});

test("importtariffcalculator.com's counts drifting from 4 of 7 is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  const host = broken.capture.hosts.find((entry) => entry.host === "importtariffcalculator.com");
  host.operations.charged402 = 3;
  assert.match(problems(broken).join("\n"), /importtariffcalculator\.com's operations/);
});

test("llms.txt recorded as a parsed price is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  broken.capture.hosts[0].proseSources[0].parsedAsPrice = true;
  assert.match(problems(broken).join("\n"), /llms\.txt parsedAsPrice/);
});

test("the 22-of-33 figure dropping its read date is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  broken.capture.readAt = "2026-12-15";
  assert.match(problems(broken).join("\n"), /read date/);
});

test("an operation total that no longer sums to 22 of 33 is caught", () => {
  const broken = { ...site, capture: clone(site.capture) };
  broken.capture.hosts[3].operations.charged402 += 1;
  assert.match(problems(broken).join("\n"), /operation totals/);
});

test("a section that stops saying llms.txt is not a price is caught", () => {
  const broken = { ...site, section: site.section.replace(/parsed as a price/g, "shown") };
  assert.match(problems(broken).join("\n"), /not parsed as a price|data-price-source-prose/);
});

test("the /liveness page dropping the section is caught", () => {
  const broken = { ...site, page: site.page.replaceAll("PriceSourceSection", "Nothing") };
  assert.match(problems(broken).join("\n"), /does not render PriceSourceSection/);
});

test("a ladder reordered in the lib is caught", () => {
  const broken = { ...site, lib: `"challenge" ${site.lib.replaceAll('"challenge"', '"tmp"').replace('"x-payment-info"', '"challenge"').replace('"tmp"', '"x-payment-info"')}` };
  assert.match(problems(broken).join("\n"), /ladder/);
});

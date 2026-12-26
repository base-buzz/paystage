#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-shared-payee-overlap.mjs` (#1949, R807).
 *
 * A guard that has only ever passed is an assumption. Each case below takes the real record or
 * note, breaks exactly one promised property, and asserts the guard notices.
 *
 *   node --test scripts/check-shared-payee-overlap.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { evaluate, forbiddenClaims, loadWorkspace } from "./check-shared-payee-overlap.mjs";

const loaded = loadWorkspace();
const NOTE = "docs/research/r807-overlap-senders-2026-12-24.md";
const clone = (value) => JSON.parse(JSON.stringify(value));
const problems = (record = clone(loaded.record), surfaces = { ...loaded.surfaces }) =>
  evaluate({ record, surfaces });

test("the committed record and surfaces pass the guard", () => {
  assert.deepEqual(problems(), []);
});

test("x402scan naming a host is refused", () => {
  const record = clone(loaded.record);
  record.labels.headline =
    "x402scan names moonbeam as the seller for 0x480cd4 — the 6 senders are multi-seller x402scan buyers (unique_sellers 24–352), and only 27 of their 15,912 transfers go to the shared address.";
  assert.match(problems(record).join("\n"), /implies x402scan names a host/);
});

test("the overlap as the shared payee's demand is refused", () => {
  const record = clone(loaded.record);
  record.labels.rule =
    "The overlap is the shared payee's demand: 27 of the 6 buyers' 15,912 transfers (about 0.17%) go to the shared address. The 6 are general multi-seller buyers, not moonbeam or bitrefill customers.";
  assert.match(problems(record).join("\n"), /states the overlap as the shared payee's demand/);
});

test("calling the 6 moonbeam or bitrefill customers is refused", () => {
  const record = clone(loaded.record);
  record.labels.rule =
    "The overlap is not the shared payee's demand. The 6 are moonbeam or bitrefill customers, not general multi-seller buyers.";
  assert.match(problems(record).join("\n"), /moonbeam's or bitrefill's customers/);
});

test("a note that implies a named x402scan seller is refused", () => {
  const surfaces = { ...loaded.surfaces, [NOTE]: `${loaded.surfaces[NOTE]}\n\nx402scan lists the shared seller as moonbeam.\n` };
  assert.match(problems(clone(loaded.record), surfaces).join("\n"), /implies x402scan names a host/);
});

test("a note that turns the overlap into demand is refused", () => {
  const surfaces = { ...loaded.surfaces, [NOTE]: `${loaded.surfaces[NOTE]}\n\nThe overlap proves shared demand.\n` };
  assert.match(problems(clone(loaded.record), surfaces).join("\n"), /states the overlap as the shared payee's demand/);
});

test("a record read date other than 2026-12-24 is refused", () => {
  const record = clone(loaded.record);
  record.measured_on = "2026-12-25";
  assert.match(problems(record).join("\n"), /measured_on is "2026-12-25"/);
});

test("a drifted seller-row buyer count is refused", () => {
  const record = clone(loaded.record);
  record.x402scan_seller_rows.rows[0].unique_buyers = 11;
  assert.match(problems(record).join("\n"), /0x480cd4 is not 24 tx \/ 10 buyers/);
});

test("a note missing the required overlap label is refused", () => {
  const surfaces = {
    ...loaded.surfaces,
    [NOTE]: loaded.surfaces[NOTE].replace("unique_sellers` 24–352", "unique_sellers` 24"),
  };
  assert.match(problems(clone(loaded.record), surfaces).join("\n"), /docs note cites unique_sellers 24–352/);
});

test("the forbidden-claim detector's bad fixtures are all refused by name", () => {
  for (const sentence of [
    "x402scan names moonbeam as the seller for 0x480cd4.",
    "The x402scan seller row for 0x3574 is bitrefill.",
    "The overlap is the shared payee's demand.",
    "The 6 senders are the shared payee's demand.",
    "The 6 senders are moonbeam or bitrefill customers.",
  ]) {
    assert.ok(forbiddenClaims(sentence, "fixture").length > 0, `expected a refusal for: ${sentence}`);
  }
});

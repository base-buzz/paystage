#!/usr/bin/env node
/**
 * #1986 — the live-page reader must not flag the word "null" in explanatory copy.
 *
 * state-of-x402 and 402board both explain a null field in a sentence. The reader must still
 * catch a null literal rendered as a value, and still catch undefined / NaN / [object Object].
 *
 *   node --test scripts/check-live-pages.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { findBrokenTokens } from "./check-live-pages.mjs";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/live-pages-prose.json", import.meta.url), "utf8"));

test("the fixtures carry both current sentences and the check does not fail on them", () => {
  assert.ok(FIXTURE.sentences.length >= 2);
  const sources = FIXTURE.sentences.map((entry) => entry.source);
  assert.ok(sources.includes("state-of-x402"));
  assert.ok(sources.includes("402board"));
  for (const entry of FIXTURE.sentences) {
    assert.match(entry.text, /\bnull\b/i);
    assert.deepEqual(findBrokenTokens(`<main><p>${entry.text}</p></main>`), [], entry.source);
    assert.deepEqual(findBrokenTokens(entry.text, { text: true }), [], `${entry.source} (plain text)`);
  }
  for (const entry of FIXTURE.notes) {
    assert.match(entry.text, /\bnull\b/i);
    assert.deepEqual(findBrokenTokens(`<div class="sx-stat-note">${entry.text}</div>`), [], entry.source);
  }
});

test("a null literal rendered as a value is still flagged", () => {
  const cases = [
    ["bare element", "<div><span>null</span></div>"],
    ["bare table cell", "<table><tr><td>null</td><td>ok</td></tr></table>"],
    ["glued to a value symbol", "<p>versions producing traffic: 15538 ×null, 0.8.15 ×null</p>"],
    ["label and colon", "<div>price: null</div>"],
    ["number suffix", "<div>balance null%</div>"],
  ];
  for (const [label, html] of cases) {
    assert.notDeepEqual(findBrokenTokens(html), [], label);
  }
});

test("undefined, NaN and [object Object] stay broken anywhere in visible text", () => {
  assert.notDeepEqual(findBrokenTokens("<p>rank undefined.</p>"), []);
  assert.notDeepEqual(findBrokenTokens("<div><span>NaN</span></div>"), []);
  assert.notDeepEqual(findBrokenTokens("<p>[object Object]</p>"), []);
});

test("an inline code mention inside a prose sentence is ignored, a bare code value is not", () => {
  assert.deepEqual(findBrokenTokens("<p>The value is <code>null</code> when no reading exists.</p>"), []);
  assert.notDeepEqual(findBrokenTokens("<p>value: <code>null</code></p>"), []);
});

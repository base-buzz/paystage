#!/usr/bin/env node
/**
 * #1066's proof for the fallback guard: it bites on a render path that writes its own sentence, and stays
 * silent on a path that uses the shared Figure, on comments, and on a tooltip.
 *
 *   node --test scripts/check-figure-fallbacks.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";

import { findFallbackCopies } from "./check-figure-fallbacks.mjs";

const FILE = "apps/console/src/components/fixture.tsx";

test("trips on a hand-rolled fallback literal", () => {
  const found = findFallbackCopies(FILE, 'return value === null ? "no measurement yet" : value;');
  assert.equal(found.length, 1);
  assert.equal(found[0].phrase, "no measurement yet");
  assert.equal(found[0].line, 1);
});

test("trips on JSX text and on a bare 'could not read' cell", () => {
  assert.equal(findFallbackCopies(FILE, "<strong>no comparable day</strong>").length, 1);
  assert.equal(findFallbackCopies(FILE, '<span>{"could not read"}</span>').length, 1);
});

test("does not trip on the same sentence as prose inside a longer explanation", () => {
  const line = 'reason: "SUPABASE_SERVICE_ROLE_KEY is not set, which would render as \\"never run\\" and be wrong",';
  assert.deepEqual(findFallbackCopies(FILE, line), []);
});

test("does not trip on a comment or a tooltip", () => {
  const text = [
    '// the old copy was "never run" before the shared Figure',
    '<span title="never run: the probe has no row">{value}</span>',
  ].join("\n");
  assert.deepEqual(findFallbackCopies(FILE, text), []);
});

test("does not trip on a path that reads the shared copy", () => {
  const text = 'return FIGURE_COPY.noMeasurement;\nconst view = figureView({ value, window });';
  assert.deepEqual(findFallbackCopies(FILE, text), []);
});

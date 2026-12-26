/**
 * #1792's guard is tested, not just run: a surface that prints an income figure without the
 * USDC-inflow caveat is caught, and the same surface with the marker or the shared constant passes.
 *
 * Plus a pass over the real committed bytes, so CI fails if a published surface loses its caveat or
 * the band capture stops carrying a per-transfer average.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { CAVEAT_MARKERS, checkInflowCaveat, caveatMissing } from "./check-inflow-caveat.mjs";

test("#1792 a surface printing income without the caveat is caught", () => {
  const unwarned = '<td className="num">{money(row.income7dUsd)}</td>';
  assert.deepEqual(caveatMissing(unwarned), CAVEAT_MARKERS);

  const marked = '<p data-inflow-caveat>{INFLOW_CAVEAT}</p>';
  assert.deepEqual(caveatMissing(marked), []);

  const constantOnly = "<caption>{INFLOW_CAVEAT}</caption>";
  assert.deepEqual(caveatMissing(constantOnly), []);

  const sentence = "<p>{inflowCaveatSentence()}</p>";
  assert.deepEqual(caveatMissing(sentence), []);
});

test("#1792 every committed earnings surface and band row passes", () => {
  const summary = checkInflowCaveat();
  assert.ok(summary.surfaces >= 10, `only ${summary.surfaces} earnings surfaces were found`);
  assert.ok(summary.rows > 1000, `only ${summary.rows} band rows were captured`);
  assert.ok(summary.priced > 0, "no captured row carries an advertised price");
  assert.match(summary.at, /^\d{4}-\d{2}-\d{2}$/);
});

/**
 * #918 — the sampler must spread over the population, reproduce under a seed, and refuse a prefix.
 *
 * These are shape tests, not network tests: they build a synthetic population of labelled rows and
 * inspect which indices came back. The prefix refusal is asserted on its message, because the
 * message is the part a reader sees when a bad sample is attempted.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrefixSampleRefused, PREFIX_REFUSED_MESSAGE, SAMPLE_MODES, sampleRows, strideIndices } from "./lib/api-sample.mjs";

const population = (length) => Array.from({ length }, (_, index) => ({ index, host: `host-${String(index).padStart(3, "0")}.example` }));
const indicesOf = (rows) => rows.map((row) => row.index);

test("stride on 100 rows with n=10 takes every 10th row from offset 0", () => {
  const rows = population(100);
  const sampled = sampleRows(rows, { n: 10, mode: "stride" });
  assert.equal(sampled.length, 10);
  assert.deepEqual(indicesOf(sampled), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  assert.deepEqual(strideIndices(100, 10), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
});

test("stride is evenly spread: first row, last reachable row, and no two picks adjacent", () => {
  const rows = population(101);
  const sampled = indicesOf(sampleRows(rows, { n: 10, mode: "stride" }));
  assert.equal(sampled.length, 10);
  assert.equal(sampled[0], 0);
  assert.equal(sampled.at(-1), 99);
  for (let i = 1; i < sampled.length; i += 1) assert.ok(sampled[i] - sampled[i - 1] >= 10);
});

test("a whole-population request returns every row unchanged", () => {
  const rows = population(7);
  assert.deepEqual(indicesOf(sampleRows(rows, { n: 7, mode: "stride" })), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(indicesOf(sampleRows(rows, { n: 7, mode: "uniform", seed: "seed-a" })), [0, 1, 2, 3, 4, 5, 6]);
});

test("uniform is reproducible under the same seed", () => {
  const rows = population(100);
  const first = sampleRows(rows, { n: 10, mode: "uniform", seed: "paystage-918" });
  const second = sampleRows(rows, { n: 10, mode: "uniform", seed: "paystage-918" });
  assert.equal(first.length, 10);
  assert.deepEqual(indicesOf(first), indicesOf(second));
  assert.equal(new Set(indicesOf(first)).size, 10, "a draw must not repeat a row");
});

test("uniform differs under a different seed", () => {
  const rows = population(100);
  const a = indicesOf(sampleRows(rows, { n: 10, mode: "uniform", seed: "seed-a" }));
  const b = indicesOf(sampleRows(rows, { n: 10, mode: "uniform", seed: "seed-b" }));
  assert.notDeepEqual(a, b);
});

test("uniform needs a seed and an unknown mode is refused", () => {
  const rows = population(10);
  assert.throws(() => sampleRows(rows, { n: 3, mode: "uniform" }), /needs a seed/);
  assert.throws(() => sampleRows(rows, { n: 3, mode: "diagonal" }), /mode must be one of stride, uniform/);
});

test("prefix mode throws a refusal that names the bias", () => {
  const rows = population(100);
  for (const mode of ["prefix", "head", "first", "slice"]) {
    assert.throws(
      () => sampleRows(rows, { n: 10, mode }),
      (error) => {
        assert.ok(error instanceof PrefixSampleRefused);
        assert.equal(error.message, PREFIX_REFUSED_MESSAGE);
        assert.match(error.message, /prefix sample refused/);
        assert.match(error.message, /rows\.slice\(0, n\)/);
        assert.match(error.message, /mode 'stride'/);
        assert.match(error.message, /mode 'uniform'/);
        return true;
      },
    );
  }
  assert.deepEqual(SAMPLE_MODES, ["stride", "uniform"], "prefix must never be a supported mode");
});

test("the bounded observatory samplers pass the whole population and keep no prefix slice", () => {
  /**
   * The module refuses `mode: "prefix"`, but a caller can still bypass it with `rows.slice(0, n)`
   * upstream. This guard pins the four converted call sites so a future edit cannot quietly restore
   * the prefix: each must import the shared sampler, and the exact legacy expressions must be gone.
   */
  const converted = ["sweep-payees.mjs", "probe-unvisited-hosts.mjs", "capture-host-visits.mjs", "fetch-observatory-endpoints.mjs"];
  const legacy = [
    "targets.slice(0, SAMPLE_HOSTS)",
    "targets.slice(0, PROBE_HOSTS)",
    "hosts.slice(0, limit)",
    ".sort((a, b) => a.host.localeCompare(b.host))\n  .slice(0, limit)",
  ];
  for (const file of converted) {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    assert.match(text, /from "\.\/lib\/api-sample\.mjs"/, `${file} must import the shared sampler`);
    for (const expression of legacy) {
      assert.ok(!text.includes(expression), `${file} still contains the prefix expression ${JSON.stringify(expression)}`);
    }
  }
});

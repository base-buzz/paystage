import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { computeMetrics, wilson } from "./measure.mjs";

const HERE = new URL("./", import.meta.url);
const readJsonl = (name) => readFileSync(new URL(name, HERE), "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l));
const sample = readJsonl("sample.jsonl");
const handCheck = readJsonl("hand-check.jsonl");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", HERE), "utf8"));
const metrics = JSON.parse(readFileSync(new URL("metrics.json", HERE), "utf8"));

test("the published sample is 200 entities in the three declared strata", () => {
  assert.equal(sample.length, 200);
  const by = {};
  for (const x of sample) by[x.stratum] = (by[x.stratum] ?? 0) + 1;
  assert.deepEqual(by, { merged: 100, "singleton-ny-owner": 50, "singleton-other": 50 });
  assert.equal(new Set(sample.map((x) => x.sample_index)).size, 200);
  assert.equal(new Set(sample.map((x) => x.entity_id)).size, 200);
  for (const x of sample) {
    assert.ok(x.raw_record_ids.length >= 1);
    assert.equal(x.n, x.raw_record_ids.length);
    assert.equal(x.evidence.length, x.n);
  }
});

test("the hand-check covers every sampled entity exactly once with a rationale", () => {
  assert.equal(handCheck.length, 200);
  const sampleBy = new Map(sample.map((x) => [x.sample_index, x]));
  const seen = new Set();
  for (const row of handCheck) {
    assert.ok(sampleBy.has(row.sample_index), `unknown sample_index ${row.sample_index}`);
    assert.ok(!seen.has(row.sample_index), `duplicate sample_index ${row.sample_index}`);
    seen.add(row.sample_index);
    const s = sampleBy.get(row.sample_index);
    assert.equal(row.entity_id, s.entity_id);
    assert.equal(row.stratum, s.stratum);
    assert.ok(row.rationale && row.rationale.length > 10);
    if (s.stratum === "merged") assert.ok(["correct_merge", "false_merge", "unverified_merge"].includes(row.verdict));
    else assert.ok(["correct_singleton", "missed_merge"].includes(row.verdict));
  }
  assert.equal(seen.size, 200);
});

test("the false merge partitions its records into distinct real-world entities", () => {
  const falseMerges = handCheck.filter((r) => r.verdict === "false_merge");
  assert.equal(falseMerges.length, 1);
  const fm = falseMerges[0];
  assert.equal(fm.entity_id, 45);
  assert.equal(fm.canonical_name, "HOMEOWNERS");
  assert.equal(fm.false_merge_groups.length, 3);
  const grouped = fm.false_merge_groups.flatMap((g) => g.records);
  assert.equal(grouped.length, fm.n);
  assert.equal(new Set(grouped).size, fm.n);
  assert.deepEqual([...grouped].sort(), [...fm.raw_record_ids].sort());
});

test("the recomputed metrics equal the committed metrics.json", () => {
  const recomputed = computeMetrics(sample, handCheck, manifest);
  assert.deepEqual(recomputed, metrics);
  assert.equal(metrics.precision.merge_precision_strict.k, 95);
  assert.equal(metrics.precision.merge_precision_strict.n, 100);
  assert.equal(metrics.false_merge.known_false_merges_sample, 1);
  assert.equal(metrics.false_merge.merged_entities_checked, 100);
  assert.equal(metrics.false_merge.rate_per_merged_entity, 0.01);
  assert.equal(metrics.false_merge.full_graph_known_false_merges_count, 2);
  assert.equal(metrics.false_merge.full_graph_merged_entities, 210);
  assert.equal(metrics.recall.entities_with_confirmed_missed_merge, 5);
  assert.equal(metrics.recall.entities_with_any_missed_merge, 6);
  assert.equal(metrics.pairwise.predicted_pairs, 1681);
  assert.equal(metrics.pairwise.false_pairs, 14);
  assert.equal(metrics.pairwise.true_pairs, 1663);
});

test("Wilson intervals are valid and bracket the point estimate", () => {
  const [lo, hi] = wilson(95, 100);
  assert.ok(lo < 0.95 && 0.95 < hi);
  assert.ok(lo > 0.8 && hi < 1);
  const [flo, fhi] = wilson(1, 100);
  assert.ok(flo < 0.01 && 0.01 < fhi);
  assert.ok(flo >= 0 && fhi <= 1);
});

test("every missed merge names an entity and a confidence with evidence", () => {
  const missed = handCheck.filter((r) => (r.missed_with ?? []).length > 0);
  assert.equal(missed.length, 6);
  for (const row of missed) {
    for (const m of row.missed_with) {
      assert.ok(Number.isInteger(m.entity_id));
      assert.ok(typeof m.canonical_name === "string" && m.canonical_name.length > 0);
      assert.ok(["confirmed", "uncertain"].includes(m.confidence));
      assert.ok(typeof m.evidence === "string" && m.evidence.length > 10);
      assert.ok(Number.isInteger(m.record_pairs) && m.record_pairs >= 0);
    }
  }
  const confirmed = missed.filter((r) => r.missed_with.some((m) => m.confidence === "confirmed"));
  assert.equal(confirmed.length, 5);
});

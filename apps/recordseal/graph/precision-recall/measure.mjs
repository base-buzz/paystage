#!/usr/bin/env node
/**
 * RecordSeal entity-resolution precision/recall measurement (#2166).
 *
 * Reads the published sample (sample.jsonl), the hand-check file (hand-check.jsonl) and the
 * frame manifest (manifest.json), recomputes every metric, and compares the result with the
 * committed metrics.json.
 *
 *   node measure.mjs                 # verify committed metrics against sample + hand-check
 *   node measure.mjs --write         # rewrite metrics.json from sample + hand-check
 *   node measure.mjs --staged-dir DIR  # also rebuild the graph from the staged slices and
 *                                      # verify the sample was selected deterministically
 *
 * Exit 0 consistent · 1 mismatch · 2 bad input.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERDICTS = new Set(["correct_merge", "false_merge", "unverified_merge", "correct_singleton", "missed_merge"]);
const MISSED_CONFIDENCE = new Set(["confirmed", "uncertain"]);

const fail = (code, message) => { console.error(`measure: ${message}`); process.exit(code); };

function readJsonl(path) {
  if (!existsSync(path)) fail(2, `missing ${path}`);
  return readFileSync(path, "utf8").split("\n").filter((l) => l.trim() !== "").map((l, i) => {
    try { return JSON.parse(l); } catch (e) { fail(2, `${path}:${i + 1} is not JSON — ${e.message}`); }
  });
}

/** Two-sided Wilson score interval for a binomial proportion. */
export function wilson(k, n, z = 1.959963984540054) {
  if (!Number.isFinite(n) || n <= 0) return [0, 0];
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
const pairs = (n) => (n * (n - 1)) / 2;
const round = (x, d = 6) => Number(x.toFixed(d));

export function computeMetrics(sample, handCheck, manifest) {
  const byIndex = new Map(sample.map((x) => [x.sample_index, x]));
  const seen = new Set();
  const counts = { correct_merge: 0, false_merge: 0, unverified_merge: 0, correct_singleton: 0, missed_merge: 0 };
  let predictedPairs = 0, falsePairs = 0, unverifiedPairs = 0;
  let missedConfirmedPairs = 0, missedUncertainPairs = 0;
  const missedEntitiesConfirmed = [];
  const missedEntitiesAny = [];
  const falseMerges = [];
  const unverified = [];
  const missedMerges = [];

  for (const row of handCheck) {
    if (!Number.isInteger(row.sample_index) || !byIndex.has(row.sample_index)) fail(2, `hand-check row has unknown sample_index ${row.sample_index}`);
    if (seen.has(row.sample_index)) fail(2, `hand-check has duplicate sample_index ${row.sample_index}`);
    seen.add(row.sample_index);
    const s = byIndex.get(row.sample_index);
    if (row.entity_id !== s.entity_id) fail(2, `hand-check sample_index ${row.sample_index} entity_id ${row.entity_id} != sample ${s.entity_id}`);
    if (row.stratum !== s.stratum) fail(2, `hand-check sample_index ${row.sample_index} stratum ${row.stratum} != sample ${s.stratum}`);
    if (!VERDICTS.has(row.verdict)) fail(2, `hand-check sample_index ${row.sample_index} has invalid verdict ${row.verdict}`);
    if (s.stratum === "merged" && !["correct_merge", "false_merge", "unverified_merge"].includes(row.verdict)) {
      fail(2, `merged sample_index ${row.sample_index} has non-merge verdict ${row.verdict}`);
    }
    if (s.stratum !== "merged" && !["correct_singleton", "missed_merge"].includes(row.verdict)) {
      fail(2, `singleton sample_index ${row.sample_index} has non-singleton verdict ${row.verdict}`);
    }
    if (typeof row.rationale !== "string" || row.rationale.trim() === "") fail(2, `hand-check sample_index ${row.sample_index} has no rationale`);
    counts[row.verdict] += 1;

    if (s.stratum === "merged") predictedPairs += pairs(s.n);
    if (row.verdict === "false_merge") {
      if (!Array.isArray(row.false_merge_groups) || row.false_merge_groups.length < 2) fail(2, `false_merge sample_index ${row.sample_index} must carry false_merge_groups`);
      const grouped = row.false_merge_groups.flatMap((g) => g.records);
      if (grouped.length !== s.n || new Set(grouped).size !== s.n) fail(2, `false_merge sample_index ${row.sample_index} groups must partition the ${s.n} records`);
      const groupSet = new Set(grouped);
      for (const rid of s.raw_record_ids) if (!groupSet.has(rid)) fail(2, `false_merge sample_index ${row.sample_index} group missing record ${rid}`);
      const trueWithin = row.false_merge_groups.reduce((a, g) => a + pairs(g.records.length), 0);
      falsePairs += pairs(s.n) - trueWithin;
      falseMerges.push({ entity_id: s.entity_id, canonical_name: s.canonical_name, merged_records: s.n, false_pairs: pairs(s.n) - trueWithin, groups: row.false_merge_groups.map((g) => ({ label: g.label, records: g.records })) });
    }
    if (row.verdict === "unverified_merge") {
      unverifiedPairs += pairs(s.n);
      unverified.push({ entity_id: s.entity_id, canonical_name: s.canonical_name, merged_records: s.n, rationale: row.rationale });
    }
    if (row.missed_with !== undefined) {
      if (!Array.isArray(row.missed_with)) fail(2, `sample_index ${row.sample_index} missed_with must be an array`);
      for (const m of row.missed_with) {
        if (!Number.isInteger(m.entity_id) || typeof m.canonical_name !== "string" || !MISSED_CONFIDENCE.has(m.confidence) || typeof m.evidence !== "string") {
          fail(2, `sample_index ${row.sample_index} missed_with entry incomplete`);
        }
        const rp = Number.isInteger(m.record_pairs) ? m.record_pairs : null;
        if (rp === null || rp < 0) fail(2, `sample_index ${row.sample_index} missed_with ${m.entity_id} needs non-negative record_pairs`);
        const up = Number.isInteger(m.uncertain_pairs) ? m.uncertain_pairs : 0;
        if (m.confidence === "confirmed") missedConfirmedPairs += rp; else missedUncertainPairs += rp;
        missedUncertainPairs += up;
        missedMerges.push({ sample_index: s.sample_index, entity_id: s.entity_id, canonical_name: s.canonical_name, verdict: row.verdict, missed_entity_id: m.entity_id, missed_entity_name: m.canonical_name, confidence: m.confidence, record_pairs: rp, uncertain_pairs: up, fragment: m.fragment === true, evidence: m.evidence });
      }
      missedEntitiesAny.push(s.entity_id);
      if (row.missed_with.some((m) => m.confidence === "confirmed")) missedEntitiesConfirmed.push(s.entity_id);
    }
  }
  if (seen.size !== sample.length) fail(2, `hand-check covers ${seen.size} of ${sample.length} sampled entities`);

  const mergedN = sample.filter((x) => x.stratum === "merged").length;
  const sampledN = sample.length;
  const correctMerges = counts.correct_merge;
  const confirmedMerges = counts.correct_merge + counts.false_merge;
  const falseMergeRateEntity = counts.false_merge / mergedN;
  const truePairs = predictedPairs - falsePairs - unverifiedPairs;
  const pairDenomConfirmed = truePairs + falsePairs;
  const pairRecallDenom = truePairs + missedConfirmedPairs;
  const pairRecallDenomStrict = truePairs + missedConfirmedPairs + missedUncertainPairs;
  const entityRecallConfirmedN = sample.filter((x) => {
    const row = handCheck.find((r) => r.sample_index === x.sample_index);
    if (!["correct_merge", "correct_singleton"].includes(row.verdict)) return false;
    return !(row.missed_with ?? []).some((m) => m.confidence === "confirmed");
  }).length;
  const entityRecallStrictN = sample.filter((x) => {
    const row = handCheck.find((r) => r.sample_index === x.sample_index);
    if (!["correct_merge", "correct_singleton"].includes(row.verdict)) return false;
    return (row.missed_with ?? []).length === 0;
  }).length;
  const fullMerged = manifest.frame?.merged_entities ?? 210;
  const extraFalse = Array.isArray(manifest.full_graph_known_false_merges) ? manifest.full_graph_known_false_merges : [];
  const fullFalse = extraFalse.length;

  return {
    schema: "recordseal.entity-resolution-precision-recall/v1",
    row: manifest.row,
    measured_at: manifest.measured_at,
    sample: {
      frame: "resolved entities from RecordSeal buildGraph on the three staged US slices (2,000 raw records)",
      population_entities: manifest.population_entities,
      raw_records: manifest.raw_records,
      n: sampledN,
      seed: manifest.seed,
      strata: manifest.strata,
      sample_file: "sample.jsonl",
      hand_check_file: "hand-check.jsonl",
    },
    verdicts: counts,
    precision: {
      merge_precision_strict: { k: correctMerges, n: mergedN, rate: round(correctMerges / mergedN), wilson95: wilson(correctMerges, mergedN).map((x) => round(x)) },
      merge_precision_confirmed: { k: correctMerges, n: confirmedMerges, rate: round(correctMerges / confirmedMerges), wilson95: wilson(correctMerges, confirmedMerges).map((x) => round(x)), note: "excludes the unverified_merge entities from the denominator" },
    },
    false_merge: {
      known_false_merges_sample: falseMerges.length,
      merged_entities_checked: mergedN,
      rate_per_merged_entity: round(falseMergeRateEntity),
      wilson95_per_merged_entity: wilson(counts.false_merge, mergedN).map((x) => round(x)),
      rate_per_sampled_entity: round(counts.false_merge / sampledN),
      pairwise_false_pairs: falsePairs,
      pairwise_predicted_pairs: predictedPairs,
      pairwise_false_merge_rate_strict: round((falsePairs + unverifiedPairs) / predictedPairs),
      pairwise_false_merge_rate_confirmed: round(falsePairs / predictedPairs),
      false_merges: falseMerges,
      unverified_merges: unverified,
      full_graph_known_false_merges_count: fullFalse,
      full_graph_merged_entities: fullMerged,
      full_graph_known_false_merge_rate: round(fullFalse / fullMerged),
      full_graph_known_false_merges: extraFalse,
    },
    recall: {
      entity_recall_confirmed: { k: entityRecallConfirmedN, n: sampledN, rate: round(entityRecallConfirmedN / sampledN), wilson95: wilson(entityRecallConfirmedN, sampledN).map((x) => round(x)), note: "sampled entities that are a correct merge or correct singleton and have no confirmed missed merge" },
      entity_recall_strict: { k: entityRecallStrictN, n: sampledN, rate: round(entityRecallStrictN / sampledN), wilson95: wilson(entityRecallStrictN, sampledN).map((x) => round(x)), note: "also counts uncertain missed merges against the entity" },
      entities_with_confirmed_missed_merge: missedEntitiesConfirmed.length,
      entities_with_any_missed_merge: missedEntitiesAny.length,
      missed_merge_rate_confirmed: round(missedEntitiesConfirmed.length / sampledN),
      missed_merge_rate_any: round(missedEntitiesAny.length / sampledN),
      pairwise_true_pairs: truePairs,
      pairwise_fn_confirmed: missedConfirmedPairs,
      pairwise_fn_uncertain: missedUncertainPairs,
      pairwise_recall_confirmed: { k: truePairs, n: pairRecallDenom, rate: round(truePairs / pairRecallDenom), wilson95: wilson(truePairs, pairRecallDenom).map((x) => round(x)) },
      pairwise_recall_strict: { k: truePairs, n: pairRecallDenomStrict, rate: round(truePairs / pairRecallDenomStrict), wilson95: wilson(truePairs, pairRecallDenomStrict).map((x) => round(x)) },
      missed_merges: missedMerges,
    },
    pairwise: {
      predicted_pairs: predictedPairs,
      true_pairs: truePairs,
      false_pairs: falsePairs,
      unverified_pairs: unverifiedPairs,
      precision_strict: round(truePairs / predictedPairs),
      precision_confirmed: round(truePairs / pairDenomConfirmed),
    },
  };
}

function hashKey(seed, value) { return createHash("sha256").update(`${seed}|${value}`).digest("hex"); }

async function verifyStaged(stagedDir, sample, manifest) {
  const resolver = resolve(HERE, "..", "..", "api", "src", "resolve.js");
  if (!existsSync(resolver)) {
    fail(2, `--staged-dir needs apps/recordseal/api/src/resolve.js (row #2165), which is not on this branch yet; the committed sample, hand-check and metrics are still verified offline by running without --staged-dir`);
  }
  const { buildGraph } = await import(resolver);
  const { readFileSync: rf } = await import("node:fs");
  const { join: j } = await import("node:path");
  const STAGED_SOURCES = [
    { source_id: "ny-property-assessment-rolls", file: "ny-property-assessment-slice-1000.csv", source_class: "property", version: "ny-property-assessment-rolls@2026-12-30", licence: "ny-property-assessment-rolls-openny-2026-12-30", native: (d) => `${d.swis_code ?? ""}-${d.print_key_code ?? ""}` },
    { source_id: "chicago-traffic-crashes", file: "chicago-traffic-crashes-slice-500.csv", source_class: "traffic", version: "chicago-traffic-crashes@2026-12-30", licence: "chicago-traffic-crashes-cot-2026-12-30", native: (d) => d.crash_record_id ?? "" },
    { source_id: "courtlistener-dockets-2026-09-30", file: "courtlistener-dockets-slice-500.csv", source_class: "court", version: "courtlistener-dockets-2026-09-30@2026-12-30", licence: "courtlistener-dockets-pdm-2026-12-30", native: (d) => d.id ?? "" },
  ];
  function parseCsvLine(text) {
    const out = []; let field = ""; let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch; }
      else if (ch === '"') quoted = true; else if (ch === ",") { out.push(field); field = ""; } else field += ch;
    }
    out.push(field); return out;
  }
  const sha256 = (b) => createHash("sha256").update(b).digest("hex");
  const rawRecords = [];
  for (const source of STAGED_SOURCES) {
    const buffer = rf(j(stagedDir, source.file));
    const got = sha256(buffer);
    const want = manifest.sources[source.source_id]?.sha256;
    if (want && got !== want) fail(1, `${source.file} sha256 ${got} != manifest ${want}`);
    const lines = buffer.toString("utf8").split("\n");
    const header = parseCsvLine(lines[0].replace(/^\ufeff/, ""));
    let count = 0;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]; if (line.trim() === "") continue;
      const values = parseCsvLine(line);
      const payload = Object.fromEntries(header.map((key, idx) => [key, values[idx] ?? ""]));
      rawRecords.push({ id: `${source.source_id}:${i}`, source_id: source.source_id, source_class: source.source_class, source_version: source.version, native_id: source.native(payload), retrieved_at: "2026-12-30T00:00:00Z", raw_sha256: sha256(Buffer.from(line, "utf8")), licence_record_id: source.licence, payload, source_line: i });
      count++;
    }
    if (manifest.sources[source.source_id]?.rows !== count) fail(1, `${source.file} has ${count} rows, manifest says ${manifest.sources[source.source_id]?.rows}`);
  }
  const licences = readJsonl(join(HERE, "..", "..", "api", "tests", "fixtures", "resolve", "licences.jsonl"));
  const graph = buildGraph({ rawRecords, licences });
  const all = [...graph.entities.values()];
  const merged = all.filter((e) => e.raw_record_ids.length > 1).sort((a, b) => hashKey(manifest.seed, a.id).localeCompare(hashKey(manifest.seed, b.id)));
  const single = all.filter((e) => e.raw_record_ids.length === 1).sort((a, b) => hashKey(manifest.seed, a.id).localeCompare(hashKey(manifest.seed, b.id)));
  const nyOwner = single.filter((e) => e.jurisdiction === "US-NY" && e.entity_type === "entity").sort((a, b) => hashKey(manifest.seed, `ny|${a.id}`).localeCompare(hashKey(manifest.seed, `ny|${b.id}`)));
  const other = single.filter((e) => !(e.jurisdiction === "US-NY" && e.entity_type === "entity")).sort((a, b) => hashKey(manifest.seed, `other|${a.id}`).localeCompare(hashKey(manifest.seed, `other|${b.id}`)));
  const derived = [
    ...merged.slice(0, manifest.strata.merged.sampled).map((e) => ({ e, stratum: "merged" })),
    ...nyOwner.slice(0, manifest.strata["singleton-ny-owner"].sampled).map((e) => ({ e, stratum: "singleton-ny-owner" })),
    ...other.slice(0, manifest.strata["singleton-other"].sampled).map((e) => ({ e, stratum: "singleton-other" })),
  ];
  const checks = [
    [all.length, manifest.population_entities, "population_entities"],
    [rawRecords.length, manifest.raw_records, "raw_records"],
    [merged.length, manifest.frame.merged_entities, "frame.merged_entities"],
    [single.length, manifest.frame.singleton_entities, "frame.singleton_entities"],
    [nyOwner.length, manifest.frame.singleton_ny_owner_entities, "frame.singleton_ny_owner_entities"],
    [other.length, manifest.frame.singleton_other_entities, "frame.singleton_other_entities"],
    [derived.length, sample.length, "sample length"],
  ];
  for (const [got, want, label] of checks) if (got !== want) fail(1, `${label}: derived ${got}, manifest/sample ${want}`);
  for (let i = 0; i < sample.length; i++) {
    const a = derived[i], b = sample[i];
    if (a.e.id !== b.entity_id || a.stratum !== b.stratum || a.e.canonical_name !== b.canonical_name) fail(1, `sample_index ${i + 1}: derived #${a.e.id} ${a.stratum} "${a.e.canonical_name}" != committed #${b.entity_id} ${b.stratum} "${b.canonical_name}"`);
    if (JSON.stringify(a.e.raw_record_ids) !== JSON.stringify(b.raw_record_ids)) fail(1, `sample_index ${i + 1}: raw_record_ids differ`);
  }
  console.log(`measure: staged slices verified (${rawRecords.length} records, ${all.length} entities); sample reproduces deterministically`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const flag = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true) : null; };
  const sample = readJsonl(join(HERE, "sample.jsonl"));
  const handCheck = readJsonl(join(HERE, "hand-check.jsonl"));
  const manifest = JSON.parse(readFileSync(join(HERE, "manifest.json"), "utf8"));
  const staged = flag("staged-dir");
  if (staged && staged !== true) await verifyStaged(staged, sample, manifest);
  const metrics = computeMetrics(sample, handCheck, manifest);
  if (flag("write")) {
    writeFileSync(join(HERE, "metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
    console.log(`measure: wrote metrics.json (${sample.length} entities checked)`);
  } else {
    const committedPath = join(HERE, "metrics.json");
    if (!existsSync(committedPath)) fail(2, "metrics.json is missing — run with --write");
    const committed = JSON.parse(readFileSync(committedPath, "utf8"));
    if (JSON.stringify(committed) !== JSON.stringify(metrics)) fail(1, "committed metrics.json differs from recomputed metrics — rerun with --write after reviewing the hand-check");
    console.log(`measure: PASS — ${sample.length} hand-checked entities; merge precision ${metrics.precision.merge_precision_strict.rate} (${metrics.precision.merge_precision_strict.k}/${metrics.precision.merge_precision_strict.n}), known false-merge rate ${metrics.false_merge.rate_per_merged_entity} (${metrics.false_merge.known_false_merges_sample}/${metrics.false_merge.merged_entities_checked}), entity recall ${metrics.recall.entity_recall_confirmed.rate}, pairwise precision ${metrics.pairwise.precision_strict}, pairwise recall ${metrics.recall.pairwise_recall_confirmed.rate}`);
  }
}

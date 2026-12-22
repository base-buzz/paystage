/**
 * #687 — offline tests for the Socrata snapshot series.
 *
 * Two tiny fixtures prove the diff (one added, one removed from the window, one changed, one
 * unchanged); the hash, resolution and manifest rules are exercised on fixtures too. There is no
 * network here, by design: the fetcher is `bin/socrata-snapshot.mjs`.
 *
 * Run with `node --test scripts/socrata-snapshots.test.mjs` (wired into `ci-local`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildManifest,
  canonicalJson,
  canonicalize,
  diffSnapshots,
  hashRows,
  historyWindow,
  normalizeLicence,
  projectManifest,
  resolveRecord,
  validateManifest,
  verifySnapshot,
} from "./lib/socrata-snapshots.mjs";

const KEY = "id";

function snapshot(slug, date, rows, overrides = {}) {
  const canonicalRows = rows.map(canonicalize);
  const snapshotId = `${slug}@${date}`;
  return {
    schemaVersion: 1,
    snapshotId,
    dataset: slug,
    domain: "data.example.gov",
    resourceId: "abcd-1234",
    keyField: KEY,
    capturedAt: `${date}T06:00:00.000Z`,
    sourceRowCount: canonicalRows.length + 100,
    capturedRows: canonicalRows.length,
    cap: 250,
    apiUrl: "https://data.example.gov/resource/abcd-1234.json?$order=id&$limit=250",
    contentHash: hashRows(canonicalRows),
    rows: canonicalRows,
    ...overrides,
  };
}

function snapshotEntry(doc, diff = { status: "baseline", base: null, file: null, added: 0, removed: 0, changed: 0 }) {
  return {
    snapshotId: doc.snapshotId,
    date: doc.snapshotId.slice(doc.snapshotId.indexOf("@") + 1),
    capturedAt: doc.capturedAt,
    file: `docs/state/socrata/${doc.dataset}/${doc.snapshotId.slice(doc.snapshotId.indexOf("@") + 1)}.json`,
    contentHash: doc.contentHash,
    capturedRows: doc.capturedRows,
    sourceRowCount: doc.sourceRowCount,
    rowsUpdatedAt: null,
    diff,
  };
}

function datasetEntry(slug, docs) {
  const latest = docs[docs.length - 1];
  return {
    slug,
    name: `Dataset ${slug}`,
    domain: "data.example.gov",
    resourceId: "abcd-1234",
    keyField: KEY,
    licence: {
      licenseId: "PUBLIC_DOMAIN",
      admitted: true,
      report: null,
      reason: null,
      source: "data.texas.gov Socrata licenseId",
      published: true,
      name: "Public Domain",
      termsLink: null,
      note: null,
    },
    sourceRowCount: latest.sourceRowCount,
    sourceRowCountAt: latest.capturedAt,
    rowsUpdatedAt: null,
    apiUrl: latest.apiUrl,
    cap: 250,
    snapshots: docs.map((doc, index) => {
      if (index === 0) return snapshotEntry(doc);
      const before = docs[index - 1];
      const diff = diffSnapshots(before, doc);
      return snapshotEntry(doc, {
        status: "computed",
        base: before.snapshotId,
        file: `docs/state/socrata/${slug}/${doc.snapshotId.slice(doc.snapshotId.indexOf("@") + 1)}.diff.json`,
        added: diff.counts.added,
        removed: diff.counts.removed,
        changed: diff.counts.changed,
      });
    }),
  };
}

const ROWS_BEFORE = [
  { id: "1", name: "alpha", amount: 10 },
  { id: "2", name: "bravo", amount: 20 },
  { id: "3", name: "charlie", amount: 30 },
];
const ROWS_AFTER = [
  { id: "1", name: "alpha", amount: 10 }, // unchanged
  { id: "2", name: "bravo", amount: 25 }, // changed
  { id: "4", name: "delta", amount: 40 }, // added
]; // id 3 removed from the window

test("the content hash is over values, not key order", () => {
  const a = hashRows([{ id: "1", name: "alpha", amount: 10 }]);
  const b = hashRows([{ amount: 10, name: "alpha", id: "1" }]);
  assert.equal(a, b);
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(a, hashRows([{ id: "1", name: "alpha", amount: 11 }]));
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), '{"a":[{"c":3,"d":2}],"b":1}');
});

test("a snapshot verifies its own hash and catches a tampered row", () => {
  const doc = snapshot("demo", "2026-12-03", ROWS_BEFORE);
  assert.equal(verifySnapshot(doc).ok, true);
  doc.rows[1].amount = 999;
  const result = verifySnapshot(doc);
  assert.equal(result.ok, false);
  assert.match(result.problems.join(" "), /content hash mismatch/);
});

test("the diff names one added, one removed from the window, one changed, one unchanged", () => {
  const before = snapshot("demo", "2026-11-26", ROWS_BEFORE);
  const after = snapshot("demo", "2026-12-03", ROWS_AFTER);
  const diff = diffSnapshots(before, after);
  assert.deepEqual(diff.counts, { added: 1, removed: 1, changed: 1 });
  assert.deepEqual(diff.added.map((entry) => entry.key), ["4"]);
  assert.deepEqual(diff.removed.map((entry) => entry.key), ["3"]);
  assert.deepEqual(diff.changed.map((entry) => entry.key), ["2"]);
  assert.deepEqual(diff.changed[0].fields, [{ field: "amount", from: 20, to: 25 }]);
  assert.equal(diff.from, before.snapshotId);
  assert.equal(diff.to, after.snapshotId);
});

test("the diff refuses a key that is missing or duplicated", () => {
  const before = snapshot("demo", "2026-11-26", ROWS_BEFORE);
  const duplicate = snapshot("demo", "2026-12-03", [
    { id: "1", name: "alpha" },
    { id: "1", name: "again" },
  ]);
  assert.throws(() => diffSnapshots(before, duplicate), /duplicate id 1/);
  const missing = snapshot("demo", "2026-12-03", [{ name: "no key" }]);
  assert.throws(() => diffSnapshots(before, missing), /has no id/);
});

test("a single capture is a baseline with an empty diff, and the window says so", () => {
  const doc = snapshot("demo", "2026-12-03", ROWS_BEFORE);
  const manifest = buildManifest({ datasets: [datasetEntry("demo", [doc])] });
  assert.equal(manifest.datasets[0].snapshots[0].diff.status, "baseline");
  assert.equal(manifest.historyWindow.captures, 1);
  assert.equal(manifest.historyWindow.from, manifest.historyWindow.to);
  assert.equal(manifest.historyWindow.status, "single_capture");
  assert.match(manifest.historyWindow.label, /second capture/);
  assert.match(projectManifest(manifest).copy.baseline, /empty until a second capture/);
});

test("two captures produce a computed diff whose counts agree with the two files", () => {
  const before = snapshot("demo", "2026-11-26", ROWS_BEFORE);
  const after = snapshot("demo", "2026-12-03", ROWS_AFTER);
  const dataset = datasetEntry("demo", [before, after]);
  assert.equal(dataset.snapshots[1].diff.status, "computed");
  assert.deepEqual(
    [dataset.snapshots[1].diff.added, dataset.snapshots[1].diff.removed, dataset.snapshots[1].diff.changed],
    [1, 1, 1],
  );
  const manifest = buildManifest({ datasets: [dataset] });
  assert.equal(manifest.historyWindow.from, "2026-11-26");
  assert.equal(manifest.historyWindow.to, "2026-12-03");
  assert.equal(manifest.historyWindow.status, "open");
});

test("resolution returns the capture that covered the date, with its hash", () => {
  const before = snapshot("demo", "2026-11-26", ROWS_BEFORE);
  const after = snapshot("demo", "2026-12-03", ROWS_AFTER);
  const manifest = buildManifest({ datasets: [datasetEntry("demo", [before, after])] });
  const docs = [before, after];

  const early = resolveRecord(manifest, docs, { dataset: "demo", key: "2", date: "2026-11-30" });
  assert.equal(early.found, true);
  assert.equal(early.snapshotId, before.snapshotId);
  assert.equal(early.contentHash, before.contentHash);
  assert.equal(early.row.amount, 20);

  const late = resolveRecord(manifest, docs, { dataset: "demo", key: "2", date: "2026-12-03" });
  assert.equal(late.found, true);
  assert.equal(late.snapshotId, after.snapshotId);
  assert.equal(late.contentHash, after.contentHash);
  assert.equal(late.row.amount, 25);

  const beforeFirst = resolveRecord(manifest, docs, { dataset: "demo", key: "2", date: "2026-11-01" });
  assert.equal(beforeFirst.found, false);
  assert.equal(beforeFirst.reason, "before_first_snapshot");

  const gone = resolveRecord(manifest, docs, { dataset: "demo", key: "3", date: "2026-12-03" });
  assert.equal(gone.found, false);
  assert.equal(gone.reason, "not_in_snapshot");

  const earlier = resolveRecord(manifest, docs, { dataset: "demo", key: "3", date: "2026-12-03", searchEarlier: true });
  assert.equal(earlier.found, true);
  assert.equal(earlier.snapshotId, before.snapshotId);
  assert.equal(earlier.coveredBy, after.snapshotId);

  const unknown = resolveRecord(manifest, docs, { dataset: "nope", key: "1" });
  assert.equal(unknown.reason, "unknown_dataset");
});

test("resolution refuses a snapshot whose rows no longer match its hash", () => {
  const before = snapshot("demo", "2026-11-26", ROWS_BEFORE);
  const tampered = structuredClone(before);
  tampered.rows[0].name = "changed after hashing";
  const manifest = buildManifest({ datasets: [datasetEntry("demo", [before])] });
  const result = resolveRecord(manifest, [tampered], { dataset: "demo", key: "1", date: "2026-11-26" });
  assert.equal(result.found, false);
  assert.equal(result.reason, "content_hash_mismatch");
});

function validManifest({ withSecond = false } = {}) {
  const docs = [];
  const datasets = [];
  for (let index = 0; index < 5; index += 1) {
    const slug = `dataset-${index}`;
    if (index === 0 && withSecond) {
      const before = snapshot(slug, "2026-11-26", ROWS_BEFORE);
      const after = snapshot(slug, "2026-12-03", ROWS_AFTER);
      docs.push(before, after);
      datasets.push(datasetEntry(slug, [before, after]));
    } else {
      const doc = snapshot(slug, "2026-12-03", ROWS_BEFORE);
      docs.push(doc);
      datasets.push(datasetEntry(slug, [doc]));
    }
  }
  const manifest = buildManifest({ datasets });
  const files = new Map(docs.map((doc) => [doc.snapshotId, doc]));
  for (const dataset of manifest.datasets) {
    for (const snapshot of dataset.snapshots) {
      if (snapshot.diff?.file) {
        const before = files.get(snapshot.diff.base);
        const after = files.get(snapshot.snapshotId);
        const diff = diffSnapshots(before, after);
        files.set(`diff:${snapshot.snapshotId}`, {
          schemaVersion: 1,
          dataset: dataset.slug,
          keyField: KEY,
          from: diff.from,
          to: diff.to,
          counts: diff.counts,
          added: diff.added,
          removed: diff.removed,
          changed: diff.changed,
        });
      }
    }
  }
  return { manifest, files, projection: projectManifest(manifest) };
}

test("the manifest guard accepts a baseline week and a two-capture week", () => {
  const baseline = validManifest();
  assert.deepEqual(validateManifest(baseline.manifest, baseline), []);
  const two = validManifest({ withSecond: true });
  assert.deepEqual(validateManifest(two.manifest, two), []);
});

test("the guard refuses a baseline dressed up as a diff", () => {
  const { manifest, files, projection } = validManifest();
  manifest.datasets[0].snapshots[0].diff.added = 1;
  const problems = validateManifest(manifest, { files, projection: projectManifest(manifest) });
  assert.ok(problems.some((problem) => /baseline must have an empty diff/.test(problem)));
});

test("the guard refuses a projection that disagrees with the manifest", () => {
  const { manifest, files, projection } = validManifest();
  const stale = structuredClone(projection);
  stale.historyWindow.to = "2020-01-01";
  const problems = validateManifest(manifest, { files, projection: stale });
  assert.ok(problems.some((problem) => /out of date/.test(problem)));
});

test("the guard refuses a computed diff that does not recompute", () => {
  const { manifest, files, projection } = validManifest({ withSecond: true });
  const changed = manifest.datasets[0].snapshots[1];
  const diffDoc = files.get(`diff:${changed.snapshotId}`);
  diffDoc.counts.added = 99;
  const problems = validateManifest(manifest, { files, projection });
  assert.ok(problems.some((problem) => /does not match the diff file/.test(problem)));
});

test("the guard refuses a dataset set outside the named bounds and a bad 4x4 id", () => {
  const { manifest, files, projection } = validManifest();
  manifest.datasets[0].resourceId = "not-a-4x4";
  const problems = validateManifest(manifest, { files, projection });
  assert.ok(problems.some((problem) => /not a Socrata 4x4 id/.test(problem)));

  const short = structuredClone(manifest);
  short.datasets = short.datasets.slice(0, 3);
  short.historyWindow = historyWindow(short);
  const shortProblems = validateManifest(short, { files, projection: projectManifest(short) });
  assert.ok(shortProblems.some((problem) => /5–10 entries/.test(problem)));
});

test("the guard refuses SEE_TERMS_OF_USE and an absent licence field as licence not stated", () => {
  const { manifest, files } = validManifest();
  manifest.datasets[0].licence = normalizeLicence({ licenseId: "SEE_TERMS_OF_USE", license: { name: "See Terms of Use" } });
  const termsProblems = validateManifest(manifest, { files, projection: projectManifest(manifest) });
  assert.ok(termsProblems.some((problem) => /licence not stated/.test(problem) && /SEE_TERMS_OF_USE/.test(problem)), termsProblems.join("\n"));

  const absentCopy = structuredClone(validManifest().manifest);
  absentCopy.datasets[0].licence = normalizeLicence({ license: { name: "Public Domain" } });
  const absentProblems = validateManifest(absentCopy, { files, projection: projectManifest(absentCopy) });
  assert.ok(absentProblems.some((problem) => /licence not stated/.test(problem) && /licenseId is absent/.test(problem)), absentProblems.join("\n"));
});

test("the projection carries the window and states that a change is not an accuracy claim", () => {
  const { manifest, projection } = validManifest({ withSecond: true });
  assert.match(projection.copy.disclaimer, /not a claim about the source's accuracy/);
  assert.match(projection.copy.historyWindow, /2026-11-26/);
  assert.equal(projection.cap, manifest.cap);
  assert.equal(projection.datasets.find((dataset) => dataset.slug === "dataset-0").captures, 2);
  assert.equal(projection.datasets.find((dataset) => dataset.slug === "dataset-1").diff.status, "baseline");
});

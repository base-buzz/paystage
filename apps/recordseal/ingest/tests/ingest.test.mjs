import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  buildSqlForSource,
  expectedDigest,
  loadLicences,
  loadPlans,
  parseCsvLine,
  planSource,
  sha256Hex,
  validateLicence,
} from "../lib.mjs";

const STAGED = "/srv/warehouse/datasets/recordseal";
const TMP_ROOT = join(process.cwd(), "tmp");
function tempDir(prefix) {
  mkdirSync(TMP_ROOT, { recursive: true });
  return mkdtempSync(join(TMP_ROOT, prefix));
}
const LICENCES = new URL("../licences.jsonl", import.meta.url).pathname;

test("parseCsvLine handles quotes, commas, doubled quotes and empty fields", () => {
  assert.deepEqual(parseCsvLine('a,"b,c","say ""hi""",,'), ["a", "b,c", 'say "hi"', "", ""]);
});

test("planSource validates hashes and builds per-line provenance", () => {
  const dir = tempDir("recordseal-ingest-");
  try {
    mkdirSync(join(dir, "raw"), { recursive: true });
    mkdirSync(join(dir, "provenance"), { recursive: true });
    const csv = 'id,name\n1,"Alpha, Inc."\n2,"O\'Brien"\n';
    const sliceSha = sha256Hex(Buffer.from(csv, "utf8"));
    const terms = "terms text";
    const termsSha = sha256Hex(Buffer.from(terms, "utf8"));
    writeFileSync(join(dir, "raw", "slice.csv"), csv);
    writeFileSync(join(dir, "terms.txt"), terms);
    writeFileSync(
      join(dir, "manifest.jsonl"),
      JSON.stringify({
        record_type: "staged_source",
        id: "test-source",
        name: "Test Source",
        slice: { path: "raw/slice.csv", rows: 2, bytes: Buffer.byteLength(csv), sha256: sliceSha },
        slice_download_url: "https://example.test/slice.csv",
        terms_file: "terms.txt",
      }) + "\n",
    );
    writeFileSync(
      join(dir, "provenance", "raw-manifest.json"),
      JSON.stringify({
        entries: [
          {
            id: "test-source",
            sha256: sliceSha,
            bytes: Buffer.byteLength(csv),
            retrieval_time_utc: "2026-12-29T20:00:00Z",
            source_urls: ["https://example.test/slice.csv"],
          },
        ],
      }),
    );
    const licences = new Map([
      [
        "test-licence",
        {
          record_type: "licence_record",
          licence_id: "test-licence",
          source_id: "test-source",
          status: "approved_for_staging",
          terms_sha256: termsSha,
          permits: { commercial_use: true, redistribution: true, derivative: true },
        },
      ],
    ]);
    const source = {
      source_id: "test-source",
      source_class: "property",
      jurisdiction: "US-NY",
      version: "test-source@2026-12-30",
      licence_id: "test-licence",
      native_id: (d) => d.id,
    };
    const manifest = [
      {
        id: "test-source",
        name: "Test Source",
        slice: { path: "raw/slice.csv", rows: 2, bytes: Buffer.byteLength(csv), sha256: sliceSha },
        slice_download_url: "https://example.test/slice.csv",
        terms_file: "terms.txt",
      },
    ];
    const rawManifest = {
      entries: [
        {
          id: "test-source",
          sha256: sliceSha,
          bytes: Buffer.byteLength(csv),
          retrieval_time_utc: "2026-12-29T20:00:00Z",
          source_urls: ["https://example.test/slice.csv"],
        },
      ],
    };
    const plan = planSource({ stagedDir: dir, source, manifest, rawManifest, licences });
    assert.equal(plan.records.length, 2);
    assert.equal(plan.records[0].native_id, "1");
    assert.equal(plan.records[0].raw_sha256, sha256Hex(Buffer.from('1,"Alpha, Inc."', "utf8")));
    assert.equal(plan.records[1].payload.name, "O'Brien");
    assert.equal(plan.retrievedAt, "2026-12-29T20:00:00Z");
    assert.equal(plan.licenceId, "test-licence");

    // A changed slice must fail closed.
    writeFileSync(join(dir, "raw", "slice.csv"), csv + '3,"Extra"\n');
    assert.throws(
      () => planSource({ stagedDir: dir, source, manifest, rawManifest, licences }),
      /slice sha256/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validateLicence fails closed on missing, skipped or hash-mismatched rows", () => {
  const dir = tempDir("recordseal-lic-");
  try {
    const termsPath = join(dir, "terms.txt");
    writeFileSync(termsPath, "terms");
    const termsSha = sha256Hex(Buffer.from("terms", "utf8"));
    const source = { source_id: "s", licence_id: "l" };
    const good = {
      licence_id: "l",
      source_id: "s",
      status: "approved_for_staging",
      terms_sha256: termsSha,
      permits: { commercial_use: true, redistribution: true },
    };
    assert.equal(validateLicence({ source, licence: good, termsPath }), termsSha);
    assert.throws(() => validateLicence({ source, licence: null, termsPath }), /no licence record/);
    assert.throws(
      () => validateLicence({ source, licence: { ...good, status: "skipped" }, termsPath }),
      /does not permit staging/,
    );
    assert.throws(
      () =>
        validateLicence({
          source,
          licence: { ...good, permits: { commercial_use: false, redistribution: true } },
          termsPath,
        }),
      /does not permit staging/,
    );
    assert.throws(
      () => validateLicence({ source, licence: { ...good, terms_sha256: "0".repeat(64) }, termsPath }),
      /terms_sha256/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildSqlForSource is idempotent and never promotes staged rows", () => {
  const plan = {
    source: {
      source_id: "s",
      source_class: "property",
      jurisdiction: "US-NY",
      version: "s@2026-12-30",
    },
    sourceName: "S",
    sourceUrl: "https://example.test/s.csv",
    retrievedAt: "2026-12-29T20:00:00Z",
    slicePath: "/tmp/s.csv",
    sliceSha256: "a".repeat(64),
    byteSize: 10,
    licenceId: "l",
    records: [
      { native_id: "1", raw_sha256: "b".repeat(64), payload: { name: "O'Brien" } },
    ],
  };
  const sql = buildSqlForSource(plan);
  assert.match(sql, /on conflict \(source_id\) do nothing/);
  assert.match(sql, /on conflict \(source_id, version\) do nothing/);
  assert.match(sql, /on conflict \(source_version_id, native_id\) do nothing/);
  assert.match(sql, /O''Brien/);
  assert.doesNotMatch(sql, /promoted_at/);
  assert.match(sql, /is_complete_snapshot[\s\S]*false/);
});

test("expectedDigest is order-independent", () => {
  const a = [
    { native_id: "b", raw_sha256: "2" },
    { native_id: "a", raw_sha256: "1" },
  ];
  const b = [...a].reverse();
  assert.equal(expectedDigest(a), expectedDigest(b));
});

test("staged US slices validate against manifest and licence rows", { skip: !existsSync(STAGED) }, () => {
  const licences = loadLicences(LICENCES);
  assert.equal(licences.size, 3);
  const plans = loadPlans({ stagedDir: STAGED, licencesPath: LICENCES });
  assert.deepEqual(
    plans.map((p) => [p.source.source_id, p.records.length, p.licenceId]),
    [
      ["ny-property-assessment-rolls", 1000, "ny-property-assessment-rolls-openny-2026-12-30"],
      ["chicago-traffic-crashes", 500, "chicago-traffic-crashes-cot-2026-12-30"],
      ["courtlistener-dockets-2026-09-30", 500, "courtlistener-dockets-pdm-2026-12-30"],
    ],
  );
  for (const plan of plans) {
    assert.equal(plan.records.length, new Set(plan.records.map((r) => r.native_id)).size);
    for (const r of plan.records) {
      assert.match(r.raw_sha256, /^[0-9a-f]{64}$/);
    }
  }
});

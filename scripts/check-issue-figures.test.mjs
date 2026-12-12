/**
 * #1063: the two failures the figures check exists for.
 *
 *   1. a percentage printed beside its own inputs that does not agree with them must exit 1;
 *   2. when the census changes, the generated copy the page renders must follow it — not keep yesterday's figures.
 *
 * Run with `node --test scripts/check-issue-figures.test.mjs`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRegistryCensus } from "./lib/registry-census.mjs";

const ROOT = resolve(dirname(import.meta.url.replace("file://", "")), "..");
const CHECK = join(ROOT, "scripts/check-issue-figures.mjs");
const GENERATOR = join(ROOT, "scripts/gen-registry-census.mjs");
const ORIGINS = join(ROOT, "apps/console/src/lib/origin-categories.generated.json");
const GENERATED = join(ROOT, "apps/console/src/lib/registry-census.generated.json");

const run = (script, args) => spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: "utf8" });

const source = (totals, measuredAt = "2026-11-15") =>
  JSON.stringify({ measured_at: measuredAt, source: "fixture", totals }, null, 2) + "\n";

const withTemp = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "registry-census-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("a printed percentage that disagrees with its stated numerator and denominator exits 1", () => {
  withTemp((dir) => {
    const record = buildRegistryCensus(
      source({ rows: 683, duplicates: 335, servers: 348, remote: 241, safetyVocabulary: 8, versions: { "1.0.0": 133, "0.1.0": 63 } }),
      { file: "fixture.json" },
    );
    // The exact defect the row names: the inputs are still 241/348, but the rendered copy says 70.0%.
    record.copy.description = record.copy.description.replace("69.3%", "70.0%");
    record.copy.stats[1].note = record.copy.stats[1].note.replace("69.3%", "70.0%");
    const generated = join(dir, "registry-census.generated.json");
    writeFileSync(generated, JSON.stringify(record, null, 2) + "\n");

    const result = run(CHECK, ["--generated", generated, "--origins", ORIGINS]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /disagree/);
    assert.match(result.stderr, /70\.0%/);
  });
});

test("a source whose rows minus duplicates is not its servers is refused, never published", () => {
  assert.throws(
    () =>
      buildRegistryCensus(
        source({ rows: 683, duplicates: 335, servers: 349, remote: 241, safetyVocabulary: 8, versions: { "1.0.0": 133 } }),
        { file: "bad-fixture.json" },
      ),
    /683 rows and 335 duplicates, which is 348 servers, not 349/,
  );
});

test("when the census changes, the generated copy the page renders follows it", () => {
  withTemp((dir) => {
    const changed = source(
      { rows: 700, duplicates: 350, servers: 350, remote: 245, safetyVocabulary: 10, versions: { "2.0.0": 150, "1.0.0": 50 } },
      "2026-12-01",
    );
    const sourcePath = join(dir, "census-2026-12.json");
    const generated = join(dir, "registry-census.generated.json");
    writeFileSync(sourcePath, changed);

    const generatedRun = run(GENERATOR, ["--census", sourcePath, "--out", generated]);
    assert.equal(generatedRun.status, 0, generatedRun.stdout + generatedRun.stderr);

    const record = JSON.parse(readFileSync(generated, "utf8"));
    assert.equal(record.registry.rows, 700);
    assert.equal(record.registry.servers, 350);
    assert.equal(record.registry.remote, 245);
    assert.equal(record.registry.remoteSharePercent, "70.0%");
    assert.equal(record.source.measuredAt, "2026-12-01");
    // These are the fields page.tsx renders: the four stat values and the metadata description.
    assert.deepEqual(
      record.copy.stats.map((stat) => stat.value),
      ["350", "245", "10", "150"],
    );
    assert.match(record.copy.description, /350 distinct x402 servers/);
    assert.match(record.copy.description, /70\.0% with a remote endpoint/);

    const checked = run(CHECK, ["--generated", generated, "--origins", ORIGINS]);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  });
});

test("a raw servers[] census is deduplicated by name and counted row by row", () => {
  const raw = JSON.stringify({
    measured_at: "2026-11-15",
    servers: [
      { name: "a.test/server", version: "0.1.0", remote: false, description: "an old package" },
      { name: "a.test/server", version: "1.0.0", remote: true, description: "preflight guard for agents" },
      { name: "b.test/server", version: "1.0.0", remote: false, description: "policy lookup" },
    ],
  });
  const record = buildRegistryCensus(raw, { file: "raw-2026-11.json" });
  assert.equal(record.registry.rows, 3);
  assert.equal(record.registry.duplicates, 1);
  assert.equal(record.registry.servers, 2);
  assert.equal(record.registry.remote, 1);
  assert.equal(record.registry.safetyVocabulary, 2);
  assert.equal(record.registry.remoteSharePercent, "50.0%");
  assert.deepEqual(record.registry.versions, [{ version: "1.0.0", count: 2 }]);
  assert.equal(record.source.shape, "rows");
});

test("the committed generated record is in step with its source and every printed figure agrees", () => {
  const generator = run(GENERATOR, ["--check"]);
  assert.equal(generator.status, 0, generator.stdout + generator.stderr);
  const check = run(CHECK, ["--generated", GENERATED, "--origins", ORIGINS]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

#!/usr/bin/env node
/**
 * #805: the sanctions index must be reproducible from the same bytes, its manifest must name a hash and a date for
 * every source, and every record must carry the list version a screen matched against.
 *
 * These are offline fixtures on purpose: a reproducibility test that needs the network is a test that fails on someone
 * else's outage, and a second run over a re-fetched list is not the same input. The builder's live path is the same
 * parser; only the bytes change.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  SOURCES,
  parseHttpDate,
  sourceDateFromContent,
} from "./build-sanctions-index.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUILDER = join(ROOT, "scripts", "build-sanctions-index.mjs");
const FIXTURES = join(ROOT, "scripts", "fixtures", "sanctions");

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const dirs = [];
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
process.on("exit", () => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function build(outDir, fixtures = FIXTURES) {
  return spawnSync(process.execPath, [BUILDER, "--fixtures", fixtures, "--out", outDir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
}

test("two runs over the same fixtures produce a byte-identical index", () => {
  const first = tempDir("sanctions-index-a-");
  const second = tempDir("sanctions-index-b-");

  const runA = build(first);
  const runB = build(second);
  assert.equal(runA.status, 0, `first build failed: ${runA.stdout}\n${runA.stderr}`);
  assert.equal(runB.status, 0, `second build failed: ${runB.stdout}\n${runB.stderr}`);

  const indexA = readFileSync(join(first, "index.json"));
  const indexB = readFileSync(join(second, "index.json"));
  assert.equal(sha256(indexA), sha256(indexB), "the same fixtures must produce the same index bytes");
  assert.ok(indexA.equals(indexB), "byte comparison, not only the hash");

  // The manifest's own index hash is the reproducibility claim a consumer can check.
  const manifestA = JSON.parse(readFileSync(join(first, "manifest.json"), "utf8"));
  assert.equal(manifestA.index.sha256, sha256(indexA));
});

test("the manifest records a sha256 and a date for every source", () => {
  const out = tempDir("sanctions-manifest-");
  const run = build(out);
  assert.equal(run.status, 0, run.stderr);

  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  // #806: every screen reports this timestamp, so it must exist and be a parseable ISO instant.
  assert.match(manifest.builtAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(Number.isNaN(Date.parse(manifest.builtAt)), false, "builtAt is not a parseable timestamp");
  const sources = Object.values(manifest.sources);
  assert.equal(sources.length, 3, "OFAC, EU and UK must all be present, as data or as a declared gap");

  for (const source of sources) {
    assert.equal(source.status, "ok", `${source.id} is unexpectedly a gap`);
    assert.match(source.sha256, /^[0-9a-f]{64}$/, `${source.id} has no source sha256`);
    assert.match(source.date, /^\d{4}-\d{2}-\d{2}$/, `${source.id} has no date`);
    assert.ok(source.records > 0, `${source.id} carries no records`);
    assert.equal(source.bytes > 0, true);
  }

  const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
  assert.equal(manifest.totals.records, index.records.length);
  for (const source of sources) {
    assert.equal(
      index.lists[source.id].records,
      index.records.filter((record) => record.list === source.id).length,
      `${source.id} count disagrees between manifest and index`,
    );
  }
});

test("every record names the list version it came from, and the index is sorted", () => {
  const out = tempDir("sanctions-versions-");
  const run = build(out);
  assert.equal(run.status, 0, run.stderr);

  const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
  assert.ok(index.records.length > 0);
  for (const record of index.records) {
    assert.ok(record.listVersion, `${record.id} has no listVersion`);
    assert.match(
      record.listVersion,
      new RegExp(`^${record.list.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}@\\d{4}-\\d{2}-\\d{2}\\+[0-9a-f]{12}$`),
    );
    assert.equal(record.sourceDate, record.listVersion.slice(record.listVersion.indexOf("@") + 1, record.listVersion.indexOf("@") + 11));
    assert.match(record.sourceSha256, /^[0-9a-f]{64}$/);
    assert.equal(Array.isArray(record.aliases), true);
  }

  const sorted = [...index.records].sort((a, b) => {
    if (a.list !== b.list) return a.list < b.list ? -1 : 1;
    const an = a.name.toLowerCase();
    const bn = b.name.toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  assert.deepEqual(index.records.map((record) => record.id), sorted.map((record) => record.id));
});

test("the live date is read from the list itself, not from today's clock", () => {
  const eu = SOURCES.find((source) => source.id === "eu-consolidated");
  const euText = "\uFEFFfileGenerationDate;Entity_LogicalId;Entity_SubjectType\n07/12/2026;EU.1;P\n";
  assert.equal(sourceDateFromContent(eu, euText), "2026-12-07");

  const uk = SOURCES.find((source) => source.id === "uk-sanctions-list");
  assert.equal(
    sourceDateFromContent(uk, "Report Date: 07-Dec-2026\nLast Updated,Unique ID\n"),
    "2026-12-07",
  );

  // OFAC's CSV carries no date; the publisher's HTTP Last-Modified is the date.
  assert.equal(parseHttpDate("Tue, 08 Dec 2026 14:01:50 GMT"), "2026-12-08");
  assert.equal(parseHttpDate("not a date"), null);
});

test("an unreadable source becomes a declared gap, never a silently shorter list", () => {
  const fixtures = tempDir("sanctions-gap-fixtures-");
  for (const file of readdirSync(FIXTURES)) {
    if (file === "uk-sanctions-list.csv") continue;
    writeFileSync(join(fixtures, file), readFileSync(join(FIXTURES, file)));
  }

  const out = tempDir("sanctions-gap-out-");
  const run = build(out, fixtures);
  assert.equal(run.status, 1, "a gap must fail the build");

  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.gaps.length, 1);
  assert.equal(manifest.gaps[0].source, "uk-sanctions-list");
  assert.match(manifest.gaps[0].error, /missing fixture file/);
  assert.equal(manifest.sources["uk-sanctions-list"].status, "gap");
  assert.equal(manifest.sources["uk-sanctions-list"].records, 0);

  const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
  assert.equal(
    index.records.filter((record) => record.list === "uk-sanctions-list").length,
    0,
    "no UK records may be invented when the UK fixture is absent",
  );
});

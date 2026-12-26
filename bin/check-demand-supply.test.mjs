#!/usr/bin/env node
/**
 * Fixtures for the #1228 guard: a published category without asks/sellers, a date gap over 7 days, and the clean case.
 * `node --test bin/check-demand-supply.test.mjs`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const CHECKER = resolve(HERE, "check-demand-supply.mjs");
const GENERATOR = resolve(HERE, "demand-supply-gap.mjs");
const ARTIFACT = resolve(ROOT, "docs/state/demand-supply.json");

function runChecker(args) {
  return spawnSync(process.execPath, [CHECKER, ...args], { encoding: "utf8" });
}

function withArtifact(mutate, fn) {
  const dir = mkdtempSync(join(HERE, ".demand-supply-check-"));
  try {
    const artifact = JSON.parse(readFileSync(ARTIFACT, "utf8"));
    mutate(artifact);
    const file = join(dir, "demand-supply.json");
    writeFileSync(file, JSON.stringify(artifact, null, 2));
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("passes on the committed artifact and via the bin generator shim", () => {
  const result = runChecker([]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /check-demand-supply: pass/);
  const gen = spawnSync(process.execPath, [GENERATOR, "--check"], { encoding: "utf8" });
  assert.equal(gen.status, 0, gen.stderr);
  assert.match(gen.stdout, /in sync/);
});

test("fails when a published category drops its sellers count", () => {
  withArtifact((artifact) => delete artifact.categories[0].sellers, (file) => {
    const result = runChecker(["--file", file]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /published without a named-seller count|published without a sellers count/);
  });
});

test("fails when a published category drops its asks count", () => {
  withArtifact((artifact) => delete artifact.categories[0].asks, (file) => {
    const result = runChecker(["--file", file]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /published without an asks count/);
  });
});

test("fails when issue and capture dates differ by more than 7 days, exactly 7 passes", () => {
  withArtifact(
    (artifact) => {
      artifact.asOf = "2026-12-27";
      artifact.issueSource.issueDate = "2026-12-27";
      artifact.issueSource.file = "docs/state/x402-issues-2026-12-27.json";
    },
    (file) => {
      const result = runChecker(["--file", file]);
      assert.equal(result.status, 0, result.stderr);
    },
  );
  withArtifact(
    (artifact) => {
      artifact.asOf = "2026-12-28";
      artifact.issueSource.issueDate = "2026-12-28";
      artifact.issueSource.file = "docs/state/x402-issues-2026-12-28.json";
    },
    (file) => {
      const result = runChecker(["--file", file]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /8 days apart/);
    },
  );
});

test("bin/demand-supply-gap.mjs reads the committed JSON, classifies, and writes the named artifact", () => {
  const dir = mkdtempSync(join(HERE, ".demand-supply-gen-"));
  try {
    const committed = JSON.parse(readFileSync(ARTIFACT, "utf8"));
    const out = join(dir, "demand-supply.json");
    const mirror = join(dir, "mirror.json");
    const result = spawnSync(
      process.execPath,
      [
        GENERATOR,
        "--issues",
        resolve(ROOT, committed.issueSource.file),
        "--capture",
        resolve(ROOT, committed.capture.file),
        "--out",
        out,
        "--mirror",
        mirror,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const written = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(written.asOf, committed.asOf);
    assert.equal(written.issueSource.featureProposalIssues, committed.issueSource.featureProposalIssues);
    assert.equal(written.capture.providers, committed.capture.providers);
    assert.ok(written.categories.length > 0);
    for (const category of written.categories) {
      assert.equal(typeof category.name, "string");
      assert.ok(Number.isInteger(category.asks));
      assert.ok(Number.isInteger(category.sellers));
      assert.ok(Array.isArray(category.examples));
    }
    // The write path keeps the same artifact and console mirror.
    assert.deepEqual(JSON.parse(readFileSync(mirror, "utf8")), written);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

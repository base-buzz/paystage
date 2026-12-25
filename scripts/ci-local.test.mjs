#!/usr/bin/env node
/**
 * ci-local's phase manifest and the built-HTML verdict (#1987).
 *
 * The failure this pins: a fresh worktree and a prepared checkout of the same commit gave different verdicts
 * because check-structured-data read whatever `.next` HTML happened to exist on disk. The fixture below builds
 * both checkout shapes from one tree, runs the real check in each, and requires the same verdict when no build
 * was expected and ran; only a caller that expected and ran the build may turn stale HTML into a failure.
 *
 *   node --test scripts/ci-local.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createManifest,
  recordBuilt,
  recordInstalled,
  recordSkipped,
  renderManifest,
  shouldExpectBuilt,
} from "./lib/ci-local-manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CHECK = join(HERE, "check-structured-data.mjs");
const PREPARED_FIXTURE = join(HERE, "fixtures", "ci-local", "prepared", "apps", "console", ".next", "server", "app", "index.html");

function runStructuredData(cwd, expectBuiltHtml) {
  const env = { ...process.env };
  if (expectBuiltHtml === undefined) delete env.EXPECT_BUILT_HTML;
  else env.EXPECT_BUILT_HTML = expectBuiltHtml;
  return spawnSync(process.execPath, [CHECK], { cwd, env, encoding: "utf8" });
}

test("the manifest prints one installed/built/skipped block", () => {
  const manifest = createManifest({ mode: "fast", node: "24.24.0", workflowNode: "24" });
  recordInstalled(manifest, "root");
  recordInstalled(manifest, "apps/console");
  recordBuilt(manifest, "workspace packages", "npm run build");
  recordSkipped(manifest, "Next app builds (apps/console, apps/vouchguard)", "ci-local builds workspace packages only");
  recordSkipped(manifest, "check-structured-data", "built HTML not expected — no Next build ran");
  const text = renderManifest(manifest);
  assert.match(text, /ci-local manifest \(fast, node 24\.24\.0, ci\.yml pins 24\)/);
  assert.match(text, /^\s+installed: root; apps\/console$/m);
  assert.match(text, /^\s+built: workspace packages \(npm run build\)$/m);
  assert.match(text, /^\s+skipped: Next app builds .*; check-structured-data /m);
});

test("build output is expected only when the build was expected and ran", () => {
  assert.equal(shouldExpectBuilt({ expected: true, ran: true }), true);
  assert.equal(shouldExpectBuilt({ expected: true, ran: false }), false);
  assert.equal(shouldExpectBuilt({ expected: false, ran: true }), false);
  assert.equal(shouldExpectBuilt({ expected: false, ran: false }), false);
  assert.equal(shouldExpectBuilt(undefined), false);
});

test("a fresh worktree and a prepared checkout give the same verdict for the same commit", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-local-fixture-"));
  const fresh = join(root, "fresh");
  const prepared = join(root, "prepared");
  try {
    mkdirSync(fresh, { recursive: true });
    const preparedPage = join(prepared, "apps", "console", ".next", "server", "app", "index.html");
    mkdirSync(dirname(preparedPage), { recursive: true });
    copyFileSync(PREPARED_FIXTURE, preparedPage);

    const freshResult = runStructuredData(fresh, undefined);
    const preparedResult = runStructuredData(prepared, undefined);

    assert.equal(freshResult.status, 0, freshResult.stderr);
    assert.equal(preparedResult.status, 0, preparedResult.stderr);
    assert.equal(freshResult.status, preparedResult.status, "the two checkout shapes must agree");
    assert.match(freshResult.stdout, /skipped/);
    assert.match(preparedResult.stdout, /skipped/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a built-HTML check fails only when the build was expected and ran", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-local-fixture-expected-"));
  const fresh = join(root, "fresh");
  const prepared = join(root, "prepared");
  try {
    mkdirSync(fresh, { recursive: true });
    const preparedPage = join(prepared, "apps", "console", ".next", "server", "app", "index.html");
    mkdirSync(dirname(preparedPage), { recursive: true });
    copyFileSync(PREPARED_FIXTURE, preparedPage);

    const freshExpected = runStructuredData(fresh, "1");
    assert.equal(freshExpected.status, 2, "expected build that produced no pages is not a pass");

    const preparedExpected = runStructuredData(prepared, "1");
    assert.equal(preparedExpected.status, 1, "a stale bad page is a failure once the build was expected and ran");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

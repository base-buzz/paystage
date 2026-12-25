/**
 * #1059: the payer-concentration artefact carries the window as a typed number beside its label.
 *
 * The scanner already computes `windowSeconds`; the snapshot must keep it as `window_seconds` so a panel
 * never recovers hours from `window.label`. These tests use the committed artefact and no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { payerProblems } from "./lib/market-payer-concentration.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/market-payer-concentration.generated.json");
const SCRIPT = join(ROOT, "scripts/gen-market-payer-concentration.mjs");
const block = JSON.parse(readFileSync(OUT, "utf8"));

test("#1059: the committed artefact carries window_seconds beside window.label", () => {
  assert.equal(typeof block.window_seconds, "number");
  assert.equal(block.window_seconds, block.window.seconds);
  assert.deepEqual(payerProblems(block), []);
});

test("#1059: negative — a missing window_seconds fails the guard", () => {
  const doctored = structuredClone(block);
  delete doctored.window_seconds;
  assert.ok(payerProblems(doctored).some((problem) => /window_seconds/.test(problem)));
});

test("#1059: negative — window_seconds disagreeing with window.seconds fails the guard", () => {
  const doctored = structuredClone(block);
  doctored.window_seconds = doctored.window.seconds + 1;
  assert.ok(payerProblems(doctored).some((problem) => /disagrees/.test(problem)));
});

test("#1059: --check re-derives the committed artefact", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--check"], { encoding: "utf8" });
  assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
  assert.match(result.stdout, /re-derived/);
});

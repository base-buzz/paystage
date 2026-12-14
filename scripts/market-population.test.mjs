/**
 * #1144 — the corrected addressable denominator and the redirect guard.
 *
 * Offline fixtures only: the committed sweep + R339 re-probe, plus synthetic probe rows that prove
 * a 3xx with a null payee fails the check while a followed redirect with a resolved URL passes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertNoUnresolved3xxProbes,
  buildMarketPopulation,
  populationDrift,
  readReprobeCounts,
  unresolved3xxProbeProblems,
} from "./lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));

test("the committed sweep and R339 re-probe derive the corrected denominator of 4,172", () => {
  const sweep = read("docs/state/host-sweep-2026-12-06.json");
  const reprobe = read("docs/state/null-reprobe-2026-12-13.json");
  const redirects = read("docs/state/host-sweep-redirects-2026-12-14.json");
  const population = buildMarketPopulation(sweep, reprobe, redirects);

  assert.equal(population.probed, 5113);
  assert.equal(population.answered402, 4250);
  assert.equal(population.withPayee, 4122);
  assert.equal(population.realPayee, 4120);
  assert.equal(population.never402, 863);
  assert.equal(population.null402, 128);
  assert.deepEqual(population.zeroAddresses, ["api.cleave.fi", "witan.markets"]);
  assert.equal(population.addressable, 4172);
  assert.equal(population.addressableBasis.recoverable, 50);
  assert.equal(population.addressableBasis.stillWithoutPayee, 27);
  assert.equal(population.addressableBasis.noLonger402, 51);
  assert.equal(population.addressableBasis.breakdown.addressPresentOnFirstPass, 13);
  assert.equal(population.addressableBasis.breakdown.recoveredAfterRedirect, 36);
  assert.equal(population.addressableBasis.breakdown.recoveredFromErrorPage, 1);
  assert.match(population.caveat, /floor/i);
  assert.match(population.caveat, /no body/i);

  const committed = read("docs/state/market-population.json");
  assert.deepEqual(populationDrift(committed, population), []);
  assert.deepEqual(read("apps/console/src/lib/market-population.generated.json"), committed);
});

test("a re-sweep changes the addressable denominator, and only the re-sweep inputs can", () => {
  const sweep = read("docs/state/host-sweep-2026-12-06.json");
  const reprobe = read("docs/state/null-reprobe-2026-12-13.json");
  const redirects = read("docs/state/host-sweep-redirects-2026-12-14.json");
  const base = buildMarketPopulation(sweep, reprobe, redirects);

  const nextReprobe = structuredClone(reprobe);
  nextReprobe.recoverable = 51;
  nextReprobe.stillWithoutPayee = 26;
  nextReprobe.breakdown.addressPresentOnFirstPass = 14;
  const next = buildMarketPopulation(sweep, nextReprobe, redirects);
  assert.equal(next.addressable, 4173);
  assert.deepEqual(populationDrift(base, next), ["addressable", "addressableBasis", "definitions"]);

  // A published record that says 4,172 while the inputs say 4,173 is drift.
  assert.ok(populationDrift(base, next).includes("addressable"));

  // Per-host re-probe rows, when present, are the source and must agree with the summary.
  const withRows = structuredClone(reprobe);
  withRows.rows = [
    { host: "a.example", status: 402, payee: "0xabc0000000000000000000000000000000000001", resolvedUrl: "https://a.example/x", redirected: false },
    { host: "b.example", status: 402, payee: null, resolvedUrl: "https://b.example/x", redirected: false },
    { host: "c.example", status: 404, payee: null, resolvedUrl: "https://c.example/x", redirected: true },
  ];
  withRows.reprobed = 3;
  withRows.recoverable = 1;
  withRows.stillWithoutPayee = 1;
  withRows.noLonger402 = 1;
  withRows.breakdown = null;
  assert.deepEqual(readReprobeCounts(withRows), { reprobed: 3, recoverable: 1, stillWithoutPayee: 1, noLonger402: 1, breakdown: null });
  withRows.recoverable = 2;
  assert.throws(() => readReprobeCounts(withRows), /rows give 1/);
});

test("a probe result that is 3xx with a null payee fails; a followed redirect with a resolved URL passes", () => {
  const unresolved = { host: "moved.example", status: 308, payTo: null };
  assert.equal(unresolved3xxProbeProblems([unresolved]).length, 1);
  assert.throws(() => assertNoUnresolved3xxProbes([unresolved], { label: "fixture" }), /null payee/);

  const followed = { host: "moved.example", status: 402, payTo: "0xabc0000000000000000000000000000000000001", resolvedUrl: "https://new.moved.example/v1/thing", redirected: true };
  assert.doesNotThrow(() => assertNoUnresolved3xxProbes([followed], { label: "fixture" }));

  // A stored 3xx row is allowed only when a resolution records where it landed and the final answer is not 3xx+null.
  const resolutions = [
    { host: "moved.example", resolvedUrl: "https://new.moved.example/v1/thing", redirected: true, status: 402, payee: "0xabc0000000000000000000000000000000000001" },
  ];
  assert.doesNotThrow(() => assertNoUnresolved3xxProbes([unresolved], { label: "fixture", resolutions }));
  const badResolution = [{ host: "moved.example", resolvedUrl: "https://new.moved.example/v1/thing", redirected: true, status: 308, payee: null }];
  assert.throws(() => assertNoUnresolved3xxProbes([unresolved], { label: "fixture", resolutions: badResolution }), /still HTTP 308/);
  const noUrl = [{ host: "moved.example", redirected: true, status: 402, payee: "0xabc0000000000000000000000000000000000001" }];
  assert.throws(() => assertNoUnresolved3xxProbes([unresolved], { label: "fixture", resolutions: noUrl }), /resolved URL/);
});

test("the check command exits 1 on a 3xx-with-null probe fixture and 0 on a followed one", () => {
  const dir = mkdtempSync(join(tmpdir(), "paystage-market-population-"));
  try {
    const badPath = join(dir, "bad-probe.json");
    writeFileSync(badPath, JSON.stringify({ rows: [{ host: "moved.example", status: 302, payTo: null }] }));
    let failed = null;
    try {
      execFileSync(process.execPath, [join(ROOT, "bin/check-market-population.mjs"), "--probe-file", badPath], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      failed = error;
    }
    assert.ok(failed, "the check must fail on a 3xx probe with a null payee");
    assert.equal(failed.status, 1);
    assert.match(String(failed.stderr) + String(failed.stdout), /moved\.example/);

    const goodPath = join(dir, "good-probe.json");
    writeFileSync(goodPath, JSON.stringify({ rows: [{ host: "moved.example", status: 402, payTo: "0xabc0000000000000000000000000000000000001", resolvedUrl: "https://new.example/x" }] }));
    const out = execFileSync(process.execPath, [join(ROOT, "bin/check-market-population.mjs"), "--probe-file", goodPath], { encoding: "utf8" });
    assert.match(out, /OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

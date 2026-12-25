/**
 * #1137 (paystage half) — the rotation diff, the history retention and the correction refusal.
 *
 * Offline fixtures pin the three ways a rotation count can be inflated: an added host, a removed
 * host and a null payTo in either sweep. The committed 2026-12-06 → 2026-12-19 pair is re-derived
 * and compared with the console mirror, so the published line cannot be typed by hand.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildRotationRecord,
  diffPair,
  hostPayTo,
  listSweeps,
  newPayerCorrectionDecision,
  newPayerCorrectionProblems,
  readSweep,
  rotationLine,
  rotationRecordProblems,
  scanCorrectionFactors,
} from "./lib/sweep-rotations.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EVM = (hex) => `0x${hex.repeat(40).slice(0, 40)}`;

function sweep(date, rows) {
  return { date, name: `host-sweep-${date}.json`, rows, at: null, complete: true, fetched: rows.length, sourceTotal: rows.length, sha256: null };
}

test("a differing payTo is a rotation; an add, a remove and a null are not", () => {
  const from = sweep("2026-01-01", [
    { host: "h1", payTo: EVM("a") },
    { host: "h2", payTo: EVM("b") },
    { host: "h3", payTo: null },
    { host: "h4", payTo: EVM("c") },
    { host: "h5", payTo: EVM("d") },
    { host: "h7", payTo: null },
  ]);
  const to = sweep("2026-01-02", [
    { host: "h1", payTo: EVM("a") },
    { host: "h2", payTo: EVM("e") },
    { host: "h3", payTo: EVM("f") },
    { host: "h4", payTo: null },
    { host: "h6", payTo: EVM("1") },
    { host: "h7", payTo: null },
  ]);
  const pair = diffPair({ ...from, ...hostPayTo(from.rows), date: from.date }, { ...to, ...hostPayTo(to.rows), date: to.date });
  assert.equal(pair.rotationsObserved, 1, "only h2 differs with a payTo in both");
  assert.deepEqual(pair.rotations.map((rotation) => rotation.host), ["h2"]);
  assert.equal(pair.hostsInBoth, 5);
  assert.equal(pair.hostsWithPayToInBoth, 2, "the denominator is hosts with a payTo in both, not hosts in both");
  assert.equal(pair.added, 1, "an added host is not a rotation");
  assert.equal(pair.removed, 1, "a removed host is not a rotation");
  assert.equal(pair.payeeAppeared, 1, "null→address is a coverage change");
  assert.equal(pair.payeeDisappeared, 1, "address→null is a coverage change");
  assert.equal(pair.nullPayeeBoth, 1);
});

test("an EVM checksum re-casing differs as a string and is reported separately", () => {
  const upper = `0x${"AbCdEf".repeat(7).slice(0, 40)}`;
  assert.equal(upper.length, 42);
  const lower = upper.toLowerCase();
  const from = sweep("2026-01-01", [{ host: "h", payTo: upper }]);
  const to = sweep("2026-01-02", [{ host: "h", payTo: lower }]);
  const record = buildRotationRecord([from, to]);
  assert.equal(record.rotationsObserved, 1, "the shared rule compares the payTo string as written");
  assert.equal(record.caseOnlyRotations, 1);
  assert.equal(record.pairs[0].caseOnly[0].host, "h");
});

test("a zero rotation count refuses a new-payer correction factor", () => {
  const from = sweep("2026-01-01", [{ host: "h", payTo: EVM("a") }]);
  const to = sweep("2026-01-02", [{ host: "h", payTo: EVM("a") }]);
  const record = buildRotationRecord([from, to]);
  assert.equal(record.rotationsObserved, 0);
  assert.equal(record.newPayerCorrection.allowed, false);
  assert.match(record.newPayerCorrection.reason, /refused: 0 rotations observed/);
  assert.match(rotationLine(record), /^rotations observed: 0 — zero payee changes across 1 host with a decoded payTo in both sweeps/);
  assert.match(record.line, /\(2026-01-01 → 2026-01-02; 1 adjacent pair\)/);
});

test("the refusal fires on a named factor while rotations are 0 and clears once one exists", () => {
  const factors = scanCorrectionFactors([
    { label: "copy.ts", text: "const NEW_PAYER_CORRECTION = 1.2;\nconst newPayerCorrection = 1.2;\n" },
    { label: "surface.tsx", text: "apply the new-payer correction factor to the count\n" },
  ]);
  assert.equal(factors.length, 3);
  assert.deepEqual(newPayerCorrectionProblems({ rotationsObserved: 0 }, factors).length, 3);
  assert.deepEqual(newPayerCorrectionProblems({ rotationsObserved: 1 }, factors), []);
  // A refusal sentence and "seen earliest" are not applications of a factor.
  assert.deepEqual(
    scanCorrectionFactors([{ label: "copy.ts", text: "Never apply a new-payer correction factor; a payee seen earliest in our window is counted as seen.\n" }]),
    [],
  );
  assert.equal(newPayerCorrectionDecision(0).allowed, false);
  assert.equal(newPayerCorrectionDecision(1).allowed, true);
});

test("the committed 2026-12-06 → 2026-12-19 pair re-derives and matches the console mirror", () => {
  const files = listSweeps(join(ROOT, "docs/state"));
  assert.deepEqual(files.map((file) => file.date), ["2026-12-06", "2026-12-19"], "every dated sweep is retained; the 404-class sweep is not a normal sweep");
  const record = buildRotationRecord(files.map((file) => ({ ...file, ...readSweep(file.path) })));
  assert.equal(record.sweeps.length, 2);
  assert.equal(record.pairsCompared, 1);
  assert.equal(record.pairs[0].from, "2026-12-06");
  assert.equal(record.pairs[0].to, "2026-12-19");
  assert.equal(record.pairs[0].hostsInBoth, 4604);
  assert.equal(record.hostsCompared, 3420, "hosts with a decoded payTo in both sweeps");
  assert.equal(record.rotationsObserved, 55, "the real count on this pair — not 0 as the row expected");
  assert.equal(record.caseOnlyRotations, 13);
  assert.equal(record.newPayerCorrection.allowed, true);
  assert.match(record.line, /^rotations observed: 55 — 3,420 hosts with a decoded payTo in both sweeps \(2026-12-06 → 2026-12-19; 1 adjacent pair\)/);

  const mirror = readFileSync(join(ROOT, "apps/console/src/lib/sweep-rotations.generated.json"), "utf8");
  assert.equal(`${JSON.stringify(record, null, 2)}\n`, mirror, "the console mirror is the re-derivation, not a copy");
  assert.deepEqual(rotationRecordProblems(record, record), []);
});

test("a record whose count is not its pair sum fails", () => {
  const from = sweep("2026-01-01", [{ host: "h", payTo: EVM("a") }]);
  const to = sweep("2026-01-02", [{ host: "h", payTo: EVM("b") }]);
  const record = buildRotationRecord([from, to]);
  const broken = structuredClone(record);
  broken.rotationsObserved = 0;
  broken.newPayerCorrection = { allowed: true, reason: "fabricated" };
  const problems = rotationRecordProblems(broken, record);
  assert.ok(problems.some((problem) => /does not equal the pair sum/.test(problem)), problems.join("\n"));
  assert.ok(problems.some((problem) => /guard does not match/.test(problem)), problems.join("\n"));
});

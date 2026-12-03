/**
 * Offline tests for the seed-harvest scoring and classification (#678).
 *
 * Every fixture is a saved shape of what `bin/harvest-seeds.mjs` read on 2026-12-03 — including the exact
 * resale sentence. The test makes no network call, so the gate cannot go red (or green) because a third
 * party's page changed.
 *
 * Run with `node --test scripts/harvest-seeds.test.mjs` (wired into `ci-local`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildQueue,
  classifyResale,
  decideCandidate,
  FAILURES,
  MINIMUMS,
  scoreCandidate,
  validateQueue,
} from "./lib/harvest-seeds.mjs";

const HERE = import.meta.dirname;
const fixtures = JSON.parse(readFileSync(join(HERE, "fixtures/harvest-seeds/candidates.json"), "utf8"));
const queueOnDisk = JSON.parse(readFileSync(join(HERE, "..", "docs/state/seed-queue.json"), "utf8"));

const byId = (id) => fixtures.candidates.find((entry) => entry.id === id);

test("each fixture scores on the four goldmines axes and files/does not file as expected", () => {
  for (const { id, candidate, expected } of fixtures.candidates) {
    const score = scoreCandidate(candidate.signals);
    assert.equal(score.total, expected.total, `${id} score`);
    const decision = decideCandidate(candidate, fixtures.minimums);
    assert.equal(decision.filed, expected.filed, `${id} filed`);
    assert.equal(decision.failure, expected.failure, `${id} failure`);
    if (!expected.filed) assert.ok(FAILURES.includes(decision.failure), `${id} names a known failure`);
  }
});

test("a prohibition wins over a grant, and no sentence is unknown", () => {
  assert.equal(classifyResale({ grant: "CC-BY 4.0", prohibition: "on-sale prohibited" }), "restricted");
  assert.equal(classifyResale({ grant: "CC0 1.0" }), "open");
  assert.equal(classifyResale({}), "unknown");
  assert.equal(classifyResale({ grant: "CC0 1.0", read: false }), "unknown");
});

test("unknown resale is a first-class answer and can never be filed", () => {
  const candidate = structuredClone(byId("fixture-gleif").candidate);
  candidate.resale = { ...candidate.resale, status: "unknown", sentence: null };
  const decision = decideCandidate(candidate, fixtures.minimums);
  assert.equal(decision.filed, false);
  assert.equal(decision.failure, "unclear");
  assert.match(decision.reason, /reuse statement/);

  const queue = buildQueue({
    generatedAt: "2026-12-03T00:00:00.000Z",
    candidates: [candidate, ...fixtures.candidates.slice(1).map((entry) => entry.candidate)],
    minimums: fixtures.minimums,
  });
  assert.ok(queue.candidates.every((entry) => entry.id !== candidate.id || entry.filed === false));
  assert.equal(queue.candidates.filter((entry) => entry.filed).length, 0);
});

test("personal data fails even when access and resale are clean and the source is large", () => {
  const candidate = structuredClone(byId("fixture-gleif").candidate);
  candidate.personalData = { present: true, classification: "fails", note: "names attached to debts and addresses" };
  const decision = decideCandidate(candidate, fixtures.minimums);
  assert.equal(decision.filed, false);
  assert.equal(decision.failure, "personal data");
  assert.match(decision.reason, /names attached to debts and addresses/);
});

test("a clean but small open dataset is too small, not filed", () => {
  const decision = decideCandidate(byId("fixture-doc-campsites").candidate, fixtures.minimums);
  assert.equal(decision.failure, "too small");
  assert.equal(decision.failures.filter((failure) => failure === "too small").length, 1);
});

test("a source without a published route fails before any licence question", () => {
  const decision = decideCandidate(byId("fixture-no-route").candidate, fixtures.minimums);
  assert.equal(decision.failure, "no access route");
});

test("the record floor is inclusive and configurable", () => {
  const candidate = structuredClone(byId("fixture-doc-campsites").candidate);
  candidate.size = { ...candidate.size, records: 1000 };
  assert.equal(decideCandidate(candidate, MINIMUMS).failure, null);
  candidate.size = { ...candidate.size, records: 999 };
  assert.equal(decideCandidate(candidate, MINIMUMS).failure, "too small");
});

test("score thresholds are the goldmines ones, not a second vocabulary", () => {
  assert.deepEqual(scoreCandidate({ formats: ["csv", "json"], ageDays: 10, datastore: true, licence: "CC0" }), {
    usefulness: 3,
    freshness: 3,
    cost: 3,
    licence: 3,
    total: 12,
    formats: ["csv", "json"],
  });
  assert.equal(scoreCandidate({ formats: ["csv"], ageDays: 500, datastore: false, licence: "CC-BY" }).freshness, 1);
  assert.equal(scoreCandidate({ formats: [], ageDays: 2000, datastore: false, licence: "" }).total, 0);
  assert.equal(scoreCandidate({ formats: ["csv"], licence: "all rights reserved" }).licence, 1);
});

test("the committed queue holds at least three scored candidates, one filed, and a reason for every unfiled one", () => {
  assert.equal(queueOnDisk.schemaVersion, 1);
  assert.ok(Array.isArray(queueOnDisk.candidates));
  assert.ok(queueOnDisk.candidates.length >= 3);
  assert.ok(queueOnDisk.candidates.some((candidate) => candidate.filed));
  assert.equal(queueOnDisk.scorecard.length, queueOnDisk.candidates.length);
  for (const candidate of queueOnDisk.candidates) {
    assert.ok(candidate.access?.url, `${candidate.id} access route`);
    assert.ok(["open", "restricted", "unknown"].includes(candidate.resale?.status), `${candidate.id} resale status`);
    assert.ok(Number.isFinite(candidate.size?.records) || Number.isFinite(candidate.size?.bytes), `${candidate.id} size`);
    assert.ok(candidate.whyPay?.line, `${candidate.id} why-pay line`);
    if (candidate.filed) assert.equal(candidate.resale.status, "open");
    else assert.ok(FAILURES.includes(candidate.failure), `${candidate.id} names a failure`);
  }
  assert.deepEqual(validateQueue(queueOnDisk), []);
});

test("validateQueue rejects a filed candidate whose resale is unknown", () => {
  const bad = structuredClone(queueOnDisk);
  const filed = bad.candidates.find((candidate) => candidate.filed);
  filed.resale.status = "unknown";
  const problems = validateQueue(bad);
  assert.ok(problems.some((problem) => /filed with resale unknown/.test(problem)));
});

#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-liveness-check-age.mjs` (#1912 / R819).
 *
 * A guard that has only ever passed is an assumption. Each case below takes the real tree or the
 * committed fixture, breaks one promise, and asserts the guard notices; the copy fixture is the
 * "live/uptime without the check age" case.
 *
 *   node --test scripts/check-liveness-check-age.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluate,
  findUnagedLiveCopy,
  liveFlagState,
  loadSite,
} from "./check-liveness-check-age.mjs";

const site = loadSite();
const fresh = () => loadSite();
const problems = (value) => evaluate(value).join("\n");

test("the real tree and the R819 fixture pass", () => {
  assert.deepEqual(evaluate(site), []);
});

test("a live:true row with an 11-20 or 12-07 check is stale against 12-19", () => {
  for (const [checkedAt, age] of [
    ["2026-12-07T21:16:40.555Z", 12],
    ["2026-11-20T05:32:01.873Z", 29],
  ]) {
    const flag = liveFlagState(true, checkedAt, "2026-12-19");
    assert.equal(flag.state, "stale");
    assert.equal(flag.staleLive, true);
    assert.equal(flag.ageDays, age);
  }
});

test("the four live:true and five live:false R819 cases are in the fixture", () => {
  assert.equal(site.fixture.liveTrueStale.length, 4);
  assert.equal(site.fixture.liveFalseCounterExamples.length, 5);
  for (const row of site.fixture.liveTrueStale) {
    assert.equal(row.live, true);
    assert.equal(row.uptime72h, 100);
    assert.equal(liveFlagState(row.live, row.checkedAt, site.fixture.snapshotAt).staleLive, true);
  }
  for (const row of site.fixture.liveFalseCounterExamples) {
    assert.equal(row.live, false);
    assert.equal(row.uptime72h, 0);
    assert.ok(row.probeStatus === 200 || row.probeStatus === 403);
    assert.equal(liveFlagState(row.live, row.checkedAt, site.fixture.snapshotAt).staleLive, false);
  }
});

test("copy that shows live or uptime72h without the check age is refused", () => {
  for (const testCase of site.fixture.badCopy) {
    assert.ok(findUnagedLiveCopy(testCase.copy).length > 0, `${testCase.name} should fail`);
  }
  for (const testCase of site.fixture.goodCopy) {
    assert.deepEqual(findUnagedLiveCopy(testCase.copy), [], `${testCase.name} should pass`);
  }
});

test("a market cell that stops printing its check age fails the guard", () => {
  const broken = fresh();
  broken.sources.marketSections = broken.sources.marketSections
    .replaceAll("liveFlagLabel(", "label(")
    .replaceAll("data-stale-check", "data-stale")
    .replaceAll("stale check", "old flag");
  const found = problems(broken);
  assert.match(found, /market live-flag cell/);
  assert.match(found, /liveFlagLabel|data-stale-check|stale check/);
});

test("a category artefact row without checkedAt fails the guard", () => {
  const broken = fresh();
  delete broken.categories.categories[0].hosts[0].checkedAt;
  assert.match(problems(broken), /has no checkedAt beside its live flag/);
});

test("a category cell that stops printing its check age fails the guard", () => {
  const broken = fresh();
  broken.sources.boardCategories = broken.sources.boardCategories
    .replaceAll("data-stale-check", "data-stale")
    .replaceAll("stale check", "old flag");
  assert.match(problems(broken), /category live-flag row/);
});

test("an uptime72h mention outside the guard fails the guard", () => {
  const broken = fresh();
  broken.uptimeFiles.push({
    path: "apps/console/src/components/board-site/NewLivenessPanel.tsx",
    text: "<span>uptime72h 100</span>",
  });
  assert.match(problems(broken), /NewLivenessPanel\.tsx mentions uptime72h/);
});

test("a fixture that turns a live:true stale row fresh fails the guard", () => {
  const broken = fresh();
  broken.fixture.liveTrueStale[0].checkedAt = "2026-12-18T00:00:00.000Z";
  assert.match(problems(broken), /must be stale against 2026-12-19/);
});

test("a counter-example that stops answering 200/403 fails the guard", () => {
  const broken = fresh();
  broken.fixture.liveFalseCounterExamples[0].probeStatus = 502;
  assert.match(problems(broken), /counter-example must answer 200\/403/);
});

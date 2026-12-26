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
  findStaleAsDownCopy,
  findUnagedLiveCopy,
  liveFlagState,
  livenessLabel,
  livenessState,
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

/* #1916 / R878 — a stale check is a confidence marker, never a down state. */

test("the R878 numbers and their 2026-12-23 read date are in the fixture", () => {
  const r878 = site.fixture.r878;
  assert.equal(r878.readOn, "2026-12-23");
  assert.equal(r878.liveTrue, 4353);
  assert.equal(r878.liveTrueStaleOver7d, 4353);
  assert.equal(r878.ageBucketsDays["28-34"], 3029);
  assert.equal(r878.ageBucketsDays["7-13"], 1324);
  assert.equal(r878.sample, 100);
  assert.equal(r878.answering, 96);
  assert.equal(r878.down, 4);
  assert.equal(r878.status["5xx"], 1);
  assert.equal(r878.status.error, 3);
});

test("a 30-day stale live:true check stays live, never down or dead", () => {
  const stale = livenessState(true, "2026-11-23T12:00:00.000Z", "2026-12-23", { httpStatus: 402 }, { status: 200 });
  assert.equal(stale.state, "live");
  assert.equal(stale.checkState, "stale");
  assert.equal(stale.ageDays, 30);
  assert.equal(livenessLabel(stale), "live (checked 30d ago)");
  assert.doesNotMatch(livenessLabel(stale), /\b(?:down|dead)\b/i);
});

test("only a failed probe or a 5xx last check makes a row down", () => {
  for (const httpStatus of [200, 302, 403, 404]) {
    const verdict = livenessState(true, "2026-11-23T12:00:00.000Z", "2026-12-23", { httpStatus }, { status: httpStatus });
    assert.equal(verdict.state, "live", `last check ${httpStatus} must stay live`);
    assert.equal(verdict.down, false);
  }
  const last5xx = livenessState(false, "2026-11-23T12:00:00.000Z", "2026-12-23", { httpStatus: 502 }, { status: 200 });
  assert.equal(last5xx.state, "down");
  assert.equal(last5xx.downReason, "last-check-5xx");
  const probeFailed = livenessState(true, "2026-11-23T12:00:00.000Z", "2026-12-23", { httpStatus: 402 }, { failed: true });
  assert.equal(probeFailed.state, "down");
  assert.equal(probeFailed.downReason, "probe-failed");
});

test("copy that renders a stale check as a dead host is refused, and live-with-age passes", () => {
  for (const testCase of site.fixture.staleAsDownCopy) {
    assert.ok(findStaleAsDownCopy(testCase.copy).length > 0, `${testCase.name} should fail`);
  }
  for (const testCase of site.fixture.staleLiveCopy) {
    assert.deepEqual(findStaleAsDownCopy(testCase.copy), [], `${testCase.name} should pass`);
  }
});

test("a stale live:true label that says down fails the copy rule", () => {
  const found = findStaleAsDownCopy("<span>live (checked 30d ago) · down</span>");
  assert.equal(found.length, 1);
  assert.match(found[0], /stale live check rendered as a down\/dead state/);
});

test("the guard fails when the R878 numbers or read date change", () => {
  const broken = fresh();
  broken.fixture.r878.readOn = "2026-12-19";
  assert.match(problems(broken), /R878 read date is 2026-12-19, expected 2026-12-23/);

  const brokenCount = fresh();
  brokenCount.fixture.r878.ageBucketsDays["28-34"] = 3028;
  assert.match(problems(brokenCount), /ageBucketsDays\.28-34 is 3028, expected 3029/);
});

test("the guard fails when the 30-day stale fixture stops being live-with-age", () => {
  const broken = fresh();
  broken.fixture.staleLive30d.checkedAt = "2026-12-20T12:00:00.000Z";
  assert.match(problems(broken), /30-day stale fixture is not stale|30-day stale fixture age is/);

  const brokenDown = fresh();
  brokenDown.fixture.staleLive30d.probe = { status: 503 };
  assert.match(problems(brokenDown), /30-day stale live:true fixture is down, expected live/);

  const brokenLabel = fresh();
  brokenLabel.fixture.staleLive30d.expectLabel = "down (probe failed)";
  assert.match(problems(brokenLabel), /does not match/);
});

test("the guard fails when a rendered cell drops the stale-confidence label", () => {
  const broken = fresh();
  broken.sources.marketSections = broken.sources.marketSections
    .replaceAll("livenessLabel(", "deadLabel(")
    .replaceAll("data-liveness-state", "data-state");
  const found = problems(broken);
  assert.match(found, /market live-flag cell/);
  assert.match(found, /livenessLabel|data-liveness-state/);
});

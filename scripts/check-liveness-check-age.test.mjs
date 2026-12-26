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
  findAgeAsRiskCopy,
  findAgeFiltering,
  findAgeRanking,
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

/* #1923 / R882 — check age is informational, not a risk score. */

test("the R882 fixture carries both stale cohorts at 3 of 100 down, read 2026-12-23", () => {
  const r882 = site.fixture.r882;
  assert.equal(r882.readOn, "2026-12-23");
  assert.match(r882.readOnNote, /R878/);
  assert.equal(r882.snapshotAt, "2026-12-19");
  assert.equal(r882.cohorts.length, 2);
  const newer = r882.cohorts.find((cohort) => cohort.label === "12-07/08");
  const older = r882.cohorts.find((cohort) => cohort.label === "11-20");
  assert.equal(newer.hosts, 1324);
  assert.equal(newer.checkedFrom, "2026-12-07");
  assert.equal(newer.checkedTo, "2026-12-08");
  assert.equal(older.hosts, 3029);
  assert.equal(older.checkedFrom, "2026-11-20");
  for (const cohort of [newer, older]) {
    assert.equal(cohort.sample, 100);
    assert.equal(cohort.down, 3);
    assert.equal(cohort.down / cohort.sample, older.down / older.sample);
  }
  assert.equal(newer.hosts + older.hosts, 4353);
});

test("copy that turns check age into a risk is refused, and the informational sentence passes", () => {
  for (const testCase of site.fixture.ageAsRiskCopy) {
    assert.ok(findAgeAsRiskCopy(testCase.copy).length > 0, `${testCase.name} should fail`);
  }
  for (const testCase of site.fixture.ageInformationalCopy) {
    assert.deepEqual(findAgeAsRiskCopy(testCase.copy), [], `${testCase.name} should pass`);
  }
  for (const copy of [
    "Older checks are riskier.",
    "Stale hosts are likelier down.",
    "stale = likely down",
    "Filter out stale hosts before the ranking.",
    "Rank hosts by check age.",
    "Check age is a risk score.",
    "The down rate rises with age.",
  ]) {
    assert.ok(findAgeAsRiskCopy(copy).length > 0, copy);
  }
  assert.deepEqual(
    findAgeAsRiskCopy("Check age is informational, not a risk score — both stale cohorts measured 3 of 100 down; a stale check is not a down state."),
    [],
  );
});

test("two stale cohorts with different down rates fail the fixture rule", () => {
  const broken = fresh();
  broken.fixture.r882.cohorts.find((cohort) => cohort.label === "11-20").down = 5;
  assert.match(problems(broken), /puts a different down rate on the two stale cohorts/);
  assert.match(problems(broken), /has no measured gradient/);
});

test("a fixture field that attaches a down rate or risk to age fails the rule", () => {
  const broken = fresh();
  broken.fixture.r882.downRateByAge = { "28-34": 0.05, "7-13": 0.03 };
  assert.match(problems(broken), /no down rate may be attached to check age/);
});

test("the R882 read date and its R878 provenance are pinned", () => {
  const brokenRead = fresh();
  brokenRead.fixture.r882.readOn = "2026-12-26";
  assert.match(problems(brokenRead), /R882 read date is 2026-12-26, expected 2026-12-23/);

  const brokenNote = fresh();
  brokenNote.fixture.r882.readOnNote = "a later read";
  assert.match(problems(brokenNote), /does not say whose read date it carries/);
});

test("a market surface that sorts hosts by checkedAt fails the audit", () => {
  const broken = fresh();
  broken.ageAudit["apps/console/src/components/board-site/MarketSections.tsx"] +=
    "\nconst ranked = [...market.rows].sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt));\n";
  assert.match(problems(broken), /MarketSections\.tsx:\d+ sorts by check age\/liveness/);
});

test("a rendering surface that filters out stale rows fails the audit", () => {
  const broken = fresh();
  broken.ageAudit["apps/console/src/components/board-site/LivenessHostRows.tsx"] +=
    "\nconst freshOnly = rows.filter((row) => !String(row.checkedAt).startsWith(\"2026-11-20\"));\n";
  assert.match(problems(broken), /LivenessHostRows\.tsx:\d+ filters hosts by check age\/liveness/);
  assert.ok(findAgeRanking("dates.sort()", "display.ts").length === 0);
  assert.ok(findAgeFiltering("rows.filter((row) => row.state === \"stale\").length", "count.ts").length > 0);
});

test("a surface that drops the age-is-informational sentence fails", () => {
  const broken = fresh();
  broken.sources.marketSections = broken.sources.marketSections.replaceAll("data-check-age-not-risk", "data-check-age");
  assert.match(problems(broken), /market live-flag cell.*data-check-age-not-risk|no longer prints "data-check-age-not-risk"/);
});

/**
 * Offline tests for the alpha manifest (#685).
 *
 * The fixtures are shapes of what `bin/alpha-manifest.mjs` reads, not new network calls, so the
 * gate cannot go red because a third party changed a page. The four buyer-value axes are tested
 * where they live (`scripts/harvest-seeds.test.mjs`); here the two new axes, the combination
 * bound, the resale rules and the manifest guard are exercised.
 *
 * Run with `node --test scripts/alpha-manifest.test.mjs` (wired into `ci-local`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  effortEstimate,
  findCadence,
  findHistory,
  historyDepth,
  isPersonalData,
  licenceTokenFromSentence,
  matchLicence,
  parseRobots,
  rankScore,
  stratify,
} from "./lib/alpha-sources.mjs";
import { scoreCandidate } from "./lib/harvest-seeds.mjs";
import { buildManifest, check } from "../bin/alpha-manifest.mjs";

const READ_AT = "2026-12-03";
const GRANT_SENTENCE = "All Government-created content on sec.gov and EDGAR public filing content are free to access and reuse.";
const PROHIBITION_SENTENCE = "we grant you a revocable, non-transferable, non-exclusive licence to access and use the Site for personal, non-commercial purposes.";

function row(id, overrides = {}) {
  const signals = { formats: ["csv", "json"], ageDays: 1, datastore: true, licence: "CC-BY 4.0" };
  const four = scoreCandidate(signals);
  return {
    id,
    name: `Source ${id}`,
    what: "A public dataset.",
    org: `Org ${id}`,
    population: { list: "fixture", listUrl: "https://example.test/list", datasetUrl: `https://example.test/${id}` },
    access: { url: `https://example.test/${id}`, method: "GET", status: 200, reached: "HTTP 200", formats: ["csv", "json"] },
    robots: { checked: true, url: "https://example.test/robots.txt", status: "allowed", rule: null },
    resale: { status: "open", sentence: GRANT_SENTENCE, sourceUrl: "https://example.test/terms", readAt: READ_AT, licence: "CC-BY 4.0", kind: "grant", note: null },
    history: {
      stated: true,
      earliestYear: 1993,
      latestYear: null,
      years: 1993,
      asStated: "EDGAR has accepted electronic filings since 1993",
      sourceUrl: "https://example.test/about",
      readAt: READ_AT,
      score: 3,
      band: "ten years or more",
    },
    effort: { hours: 1, score: 3, basis: "one unauthenticated request returns records as JSON", kind: "api-single" },
    personalData: { present: false, matched: null },
    scope: "national",
    signals,
    score: { buyerValue: four, history: 3, effort: 3, rank: rankScore({ buyerValue: four.total, history: 3, effort: 3 }) },
    probe: { status: "ok", httpStatus: 200, at: "2026-12-03T00:00:00.000Z", readAt: READ_AT },
    obstacle: "none found",
    ...overrides,
  };
}

function manifestOf(rows) {
  return buildManifest({
    rows,
    population: { built: rows.length },
    generatedAt: "2026-12-03T00:00:00.000Z",
    readAt: READ_AT,
  });
}

const fullRows = () => Array.from({ length: 150 }, (_, index) => row(`s${String(index).padStart(3, "0")}`));

test("history depth bands come from the years the source states", () => {
  assert.equal(historyDepth({ earliestYear: 1990, asOf: 2026 }).score, 3);
  assert.equal(historyDepth({ earliestYear: 2018, asOf: 2026 }).score, 2); // 9 years
  assert.equal(historyDepth({ earliestYear: 2023, asOf: 2026 }).score, 1);
  assert.equal(historyDepth({}).score, 0);
  assert.equal(historyDepth({}).years, null);
});

test("effort is the inverse of hours, and a key route has no honest estimate", () => {
  assert.deepEqual([effortEstimate("api-single").hours, effortEstimate("api-single").score], [1, 3]);
  assert.deepEqual([effortEstimate("file").hours, effortEstimate("file").score], [2, 2]);
  assert.deepEqual([effortEstimate("api-paged").hours, effortEstimate("api-paged").score], [3, 2]);
  assert.deepEqual([effortEstimate("geo-service").hours, effortEstimate("geo-service").score], [4, 1]);
  assert.deepEqual([effortEstimate("html-js").hours, effortEstimate("html-js").score], [12, 0]);
  assert.equal(effortEstimate("key").hours, null);
  assert.equal(effortEstimate("key").score, 0);
  assert.equal(effortEstimate("nonsense").hours, 8); // unknown shape falls back to the slowest honest one
});

test("the two new axes can never overturn a one-point buyer-value gap", () => {
  assert.equal(rankScore({ buyerValue: 12, history: 0, effort: 0 }), 120);
  assert.equal(rankScore({ buyerValue: 9, history: 3, effort: 3 }), 96);
  for (let buyerValue = 0; buyerValue < 12; buyerValue += 1) {
    assert.ok(
      rankScore({ buyerValue: buyerValue + 1, history: 0, effort: 0 }) > rankScore({ buyerValue, history: 3, effort: 3 }),
      `buyer value ${buyerValue + 1} with no new axes must beat ${buyerValue} with both`,
    );
  }
});

test("the licence normalisation is the documented mapping, not a second vocabulary", () => {
  assert.equal(licenceTokenFromSentence("License Creative Commons Attribution 4.0 International"), "CC-BY 4.0");
  assert.equal(licenceTokenFromSentence("provided under a Creative Commons (CC0) license"), "CC0 1.0");
  assert.equal(licenceTokenFromSentence("Creative Commons Attribution-NonCommercial 4.0 International"), "CC BY-NC (not an open licence)");
  assert.equal(licenceTokenFromSentence("Creative Commons Attribution ShareAlike 4.0"), "CC-BY-SA");
  assert.equal(licenceTokenFromSentence("UK Open Government Licence (OGL)"), "OGL");
  assert.equal(licenceTokenFromSentence("all rights reserved"), "all rights reserved");
  assert.equal(licenceTokenFromSentence("no idea"), null);
});

test("a prohibition wins over a grant, and no sentence is unknown", () => {
  const grant = /free to access and reuse/;
  const prohibition = /non-commercial/;
  const restricted = matchLicence(`${GRANT_SENTENCE} ${PROHIBITION_SENTENCE}`, { grant, prohibition });
  assert.equal(restricted.status, "restricted");
  assert.match(restricted.sentence, /non-commercial/);
  assert.equal(matchLicence(GRANT_SENTENCE, { grant }).status, "open");
  assert.equal(matchLicence("nothing here about reuse", { grant }).status, "unknown");
  assert.equal(matchLicence("", { grant }).status, "unknown");
});

test("history comes only from a phrase-anchored statement", () => {
  const since = findHistory("The archive goes back to 1996 and is updated daily.", { asOf: 2026 });
  assert.equal(since.stated, true);
  assert.equal(since.earliestYear, 1996);
  const range = findHistory("Planning applications 2015 to 2021 for the county.", { asOf: 2026 });
  assert.equal(range.earliestYear, 2015);
  assert.equal(range.latestYear, 2021);
  const none = findHistory("A dataset of parks with no date statement.", { asOf: 2026 });
  assert.equal(none.stated, false);
  const copyright = findHistory("Copyright 2026 Example Ltd. All rights reserved.", { asOf: 2026 });
  assert.equal(copyright.stated, false);
});

test("cadence is read from the source's own sentence", () => {
  assert.equal(findCadence("This dataset is updated daily.").ageDays, 1);
  assert.equal(findCadence("Series are refreshed monthly.").ageDays, 30);
  assert.equal(findCadence("No update statement here."), null);
});

test("robots.txt: longest match wins, Allow beats Disallow at equal length", () => {
  const robots = "User-agent: *\nDisallow: /dataset/\nAllow: /dataset/open\nUser-agent: BadBot\nDisallow: /\n";
  assert.equal(parseRobots(robots, "/dataset/secret").status, "disallowed");
  assert.equal(parseRobots(robots, "/dataset/open/x").status, "allowed");
  assert.equal(parseRobots(robots, "/api/v1").status, "allowed");
  assert.equal(parseRobots("", "/anything").status, "absent");
  assert.equal(parseRobots("User-agent: *\nDisallow:\n", "/x").status, "allowed");
});

test("a register of identifiable individuals is flagged", () => {
  assert.equal(isPersonalData("Register of Social Workers, names and addresses").present, true);
  assert.equal(isPersonalData("Electoral roll").present, true);
  assert.equal(isPersonalData("Company registration numbers and addresses").present, false);
});

test("stratify is deterministic and caps each organisation", () => {
  const candidates = [
    { id: "a", org: "X", prescore: 12, ageDays: 1 },
    { id: "b", org: "X", prescore: 11, ageDays: 1 },
    { id: "c", org: "X", prescore: 10, ageDays: 1 },
    { id: "d", org: "Y", prescore: 9, ageDays: 2 },
    { id: "e", org: "Z", prescore: 8, ageDays: 3 },
  ];
  const first = stratify(candidates, 4, 2).map((c) => c.id);
  const second = stratify([...candidates].reverse(), 4, 2).map((c) => c.id);
  assert.deepEqual(first, ["a", "b", "d", "e"]);
  assert.deepEqual(first, second);
});

test("the manifest validates, and each rule is a real gate", () => {
  assert.deepEqual(check(manifestOf(fullRows())), []);

  const short = manifestOf(fullRows().slice(0, 149));
  assert.ok(check(short).some((problem) => /expected 150 rows/.test(problem)));

  const noDate = structuredClone(manifestOf(fullRows()));
  noDate.rows[0].resale.readAt = null;
  assert.ok(check(noDate).some((problem) => /without a read date/.test(problem)));

  const publicStatus = structuredClone(manifestOf(fullRows()));
  publicStatus.rows[0].resale.status = "public";
  assert.ok(check(publicStatus).some((problem) => /"public" is not a resale status/.test(problem)));

  const bareOpen = structuredClone(manifestOf(fullRows()));
  bareOpen.rows[0].resale.sentence = "public";
  assert.ok(check(bareOpen).some((problem) => /without a quoted sentence|no grant language/.test(problem)));

  const badHistory = structuredClone(manifestOf(fullRows()));
  badHistory.rows[0].history.stated = true;
  badHistory.rows[0].history.asStated = null;
  assert.ok(check(badHistory).some((problem) => /history stated without the source sentence/.test(problem)));

  const badRank = structuredClone(manifestOf(fullRows()));
  badRank.rows[0].score.rank += 1;
  assert.ok(check(badRank).some((problem) => /rank .* does not match the formula/.test(problem)));

  const badEffort = structuredClone(manifestOf(fullRows()));
  badEffort.rows[0].effort = { hours: 1, score: 3, basis: null };
  assert.ok(check(badEffort).some((problem) => /effort has no basis/.test(problem)));

  const personalTop = structuredClone(manifestOf(fullRows()));
  const topId = personalTop.topTen[0];
  personalTop.rows.find((entry) => entry.id === topId).personalData = { present: true, matched: "electoral roll" };
  assert.ok(check(personalTop).some((problem) => /personal data in the top ten/.test(problem)));
});

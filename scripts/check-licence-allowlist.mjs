#!/usr/bin/env node
/**
 * #1265's guard: the written licence allowlist is the one admission rule for the corpus.
 *
 * It refuses:
 *   1. an admitted or refused id with no source, and a refused id with no reason or report;
 *   2. a duplicate id, an id in both lists, or counts that disagree with the arrays;
 *   3. a corpus admission that lets `SEE_TERMS_OF_USE`, an absent licence field or an id
 *      outside the allowlist in — the first two must report "licence not stated".
 *
 * Offline. No terms page is fetched and no licence is inferred from prose; the allowlist is
 * the whole rule. Exit 0 clean · 1 a problem · 2 the allowlist is unreadable.
 */
import { pathToFileURL } from "node:url";
import {
  ABSENT_REPORT,
  ALLOWLIST_PATH,
  ROOT,
  UNKNOWN_REPORT,
  admitDataset,
  loadAllowlist,
  licenceIdOf,
} from "./lib/licence-allowlist.mjs";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;

/** The admission fixtures, exercised so a rule that stopped biting is visible in the run. */
export function fixtureProblems(allowlist) {
  const problems = [];
  const expect = (name, input, admitted, report = undefined) => {
    const got = admitDataset(input, allowlist);
    if (got.admitted !== admitted) problems.push(`fixture ${name}: expected admitted=${admitted}, got ${got.admitted}`);
    if (report !== undefined && got.report !== report) {
      problems.push(`fixture ${name}: expected report ${JSON.stringify(report)}, got ${JSON.stringify(got.report)}`);
    }
  };
  for (const entry of allowlist.admitted ?? []) {
    expect(`admit ${entry.id} via licenseId`, { licenseId: entry.id }, true);
    expect(`admit ${entry.id} via license_id`, { license_id: entry.id }, true);
  }
  for (const entry of allowlist.refused ?? []) {
    expect(`refuse ${entry.id}`, { licenseId: entry.id }, false);
  }
  expect("SEE_TERMS_OF_USE reports licence not stated", { licenseId: "SEE_TERMS_OF_USE" }, false, ABSENT_REPORT);
  expect("notspecified reports licence not stated", { license_id: "notspecified" }, false, ABSENT_REPORT);
  expect("absent field (empty record)", {}, false, ABSENT_REPORT);
  expect("absent licenseId (null)", { licenseId: null }, false, ABSENT_REPORT);
  expect("absent licenseId (empty string)", { licenseId: "   " }, false, ABSENT_REPORT);
  expect("absent license_id", { license_id: undefined }, false, ABSENT_REPORT);
  expect("bare null", null, false, ABSENT_REPORT);
  expect("unknown id is not admitted", { licenseId: "MIT" }, false, UNKNOWN_REPORT);
  return problems;
}

export function checkLicenceAllowlist({ root = ROOT } = {}) {
  let allowlist;
  try {
    allowlist = loadAllowlist({ root });
  } catch (error) {
    return { unreadable: true, problems: [], summary: { path: ALLOWLIST_PATH, error: error.message } };
  }
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!isObject(allowlist)) {
    return { unreadable: false, problems: [`${ALLOWLIST_PATH}: root must be an object`], summary: { path: ALLOWLIST_PATH } };
  }
  if (!Array.isArray(allowlist.admitted)) fail(`${ALLOWLIST_PATH}: admitted[] is missing`);
  if (!Array.isArray(allowlist.refused)) fail(`${ALLOWLIST_PATH}: refused[] is missing`);
  const admitted = Array.isArray(allowlist.admitted) ? allowlist.admitted : [];
  const refused = Array.isArray(allowlist.refused) ? allowlist.refused : [];

  const seen = new Map();
  for (const [kind, entries] of [["admitted", admitted], ["refused", refused]]) {
    for (const entry of entries) {
      if (!isObject(entry)) {
        fail(`${ALLOWLIST_PATH}: ${kind} entry is not an object`);
        continue;
      }
      if (!nonEmpty(entry.id)) fail(`${ALLOWLIST_PATH}: ${kind} entry has no id`);
      if (!nonEmpty(entry.source)) fail(`${ALLOWLIST_PATH}: ${kind} id ${entry.id} names no source`);
      if (seen.has(entry.id)) fail(`${ALLOWLIST_PATH}: duplicate id ${entry.id} (${seen.get(entry.id)} and ${kind})`);
      seen.set(entry.id, kind);
      if (kind === "refused") {
        if (!nonEmpty(entry.reason)) fail(`${ALLOWLIST_PATH}: refused id ${entry.id} has no reason`);
        if (entry.report !== ABSENT_REPORT) fail(`${ALLOWLIST_PATH}: refused id ${entry.id} must report ${JSON.stringify(ABSENT_REPORT)}`);
      }
    }
  }
  for (const entry of refused) {
    if (isObject(entry) && admitted.some((candidate) => candidate.id === entry.id)) {
      fail(`${ALLOWLIST_PATH}: id ${entry.id} is both admitted and refused`);
    }
  }
  if (!refused.some((entry) => isObject(entry) && entry.id === "SEE_TERMS_OF_USE")) fail(`${ALLOWLIST_PATH}: SEE_TERMS_OF_USE must be on the refused list`);
  if (!refused.some((entry) => isObject(entry) && entry.id === "notspecified")) fail(`${ALLOWLIST_PATH}: notspecified must be on the refused list`);

  if (!isObject(allowlist.absent)) fail(`${ALLOWLIST_PATH}: absent rule is missing`);
  else {
    if (!nonEmpty(allowlist.absent.reason)) fail(`${ALLOWLIST_PATH}: absent rule has no reason`);
    if (allowlist.absent.report !== ABSENT_REPORT) fail(`${ALLOWLIST_PATH}: absent.report must be ${JSON.stringify(ABSENT_REPORT)}`);
  }

  const counts = allowlist.counts ?? {};
  if (counts.admitted !== admitted.length) fail(`${ALLOWLIST_PATH}: counts.admitted=${counts.admitted}, found ${admitted.length}`);
  if (counts.refused !== refused.length) fail(`${ALLOWLIST_PATH}: counts.refused=${counts.refused}, found ${refused.length}`);
  if (counts.distinct_ids !== admitted.length + refused.length) {
    fail(`${ALLOWLIST_PATH}: counts.distinct_ids=${counts.distinct_ids}, found ${admitted.length + refused.length}`);
  }

  for (const entry of [...admitted, ...refused]) {
    if (isObject(entry) && nonEmpty(entry.id) && licenceIdOf({ licenseId: entry.id }) !== entry.id) {
      fail(`${ALLOWLIST_PATH}: id ${entry.id} is not a readable licenseId`);
    }
  }
  problems.push(...fixtureProblems(allowlist));

  return {
    unreadable: false,
    problems,
    summary: {
      path: ALLOWLIST_PATH,
      admitted: admitted.length,
      refused: refused.length,
      distinct_ids: admitted.length + refused.length,
    },
  };
}

function main() {
  const result = checkLicenceAllowlist();
  if (result.unreadable) {
    console.error(`check-licence-allowlist: cannot read ${ALLOWLIST_PATH} — ${result.summary.error}`);
    process.exit(2);
  }
  if (result.problems.length) {
    console.error(`check-licence-allowlist: ${result.problems.length} failure(s)`);
    for (const problem of result.problems.slice(0, 25)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const summary = result.summary;
  console.log(
    `check-licence-allowlist: ${summary.admitted} admitted · ${summary.refused} refused · ${summary.distinct_ids} distinct ids · ` +
      `each names its source · SEE_TERMS_OF_USE and an absent field refused as "${ABSENT_REPORT}" · valid`,
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();

#!/usr/bin/env node
/**
 * Guard for #1627: the `outage` class is a host whose paid routes answer 5xx while its root and
 * discovery files still serve, and it is kept apart from `dead`.
 *
 *   node scripts/check-outage-class.mjs   # exit 0 clean · 1 a rule is unsupported · 2 unreadable
 *
 * Read-only, committed bytes only; the live half is scripts/probe-outage-class.mjs and this guard
 * never touches the network. It fails when:
 *
 *   1. a fixture case no longer classifies as it expects (outage, cleared, still-outage, dead);
 *   2. the committed record does not re-derive: six hosts, one origin, one payee, all outage and none
 *      dead, first-seen 5xx date and last 402 date on every row;
 *   3. any live flag comes from the observatory's lastCheck instead of the latest probe;
 *   4. the page stops rendering the class, the statement or the live-flag sentence.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  OUTAGE_CLASSES,
  REPROBE_STATES,
  assertOutageClassRecord,
  classifyOutageHost,
  classifyOutageRecord,
  latestReprobe,
  liveFlagSentence,
  outageSentence,
  summarizeOutageClass,
} from "./lib/outage-class.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  fixture: "scripts/fixtures/outage-class.json",
  record: "data/host-liveness/outage-themonexus-2026-12-18.json",
  page: "apps/console/src/app/board-site/liveness/page.tsx",
  section: "apps/console/src/components/board-site/OutageClassSection.tsx",
  lib: "apps/console/src/lib/outage-class.ts",
};

/** Load every input the guard reads; exported so a test can mutate one copy. */
export function loadOutageClassSite(root = ROOT) {
  const readText = (relative) => (existsSync(join(root, relative)) ? readFileSync(join(root, relative), "utf8") : null);
  const readJson = (relative) => {
    const text = readText(relative);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { unreadable: true };
    }
  };
  return {
    fixture: readJson(FILES.fixture),
    record: readJson(FILES.record),
    pageText: readText(FILES.page),
    sectionText: readText(FILES.section),
    libText: readText(FILES.lib),
  };
}

/** Failures, as sentences a reader can act on. Pure over one loaded site. */
export function evaluateOutageClass(site) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const { fixture, record, pageText, sectionText, libText } = site;

  // 1. The fixture pins each rule, and every case classifies.
  if (!fixture || fixture.schema !== "paystage-outage-class-fixture/v1" || !Array.isArray(fixture.cases) || fixture.cases.length === 0) {
    fail("the outage-class fixture is missing or has no cases[]");
  } else {
    for (const testCase of fixture.cases) {
      const actual = classifyOutageHost(testCase.input);
      for (const [key, expected] of Object.entries(testCase.expect ?? {})) {
        if (JSON.stringify(actual[key]) !== JSON.stringify(expected)) {
          fail(`fixture "${testCase.name}": expected ${key}=${JSON.stringify(expected)}, got ${JSON.stringify(actual[key])}`);
        }
      }
    }
    const has = (predicate) => fixture.cases.some(predicate);
    if (!has((c) => c.expect?.class === OUTAGE_CLASSES.OUTAGE && c.expect?.dead === false)) {
      fail("the fixture has no 5xx-with-serving-root/discovery case that expects outage, not dead");
    }
    if (!has((c) => c.expect?.reprobeState === REPROBE_STATES.CLEARED)) {
      fail("the fixture has no 402-re-probe case that clears an outage");
    }
    if (!has((c) => c.expect?.class === OUTAGE_CLASSES.DEAD && c.expect?.dead === true)) {
      fail("the fixture has no dead case (root and discovery 404)");
    }
    if (!has((c) => c.input?.observatoryLastCheck?.httpStatus === 402 && c.expect?.live === false)) {
      fail("the fixture has no case where a stale lastCheck 402 does not make the host live");
    }
  }

  // 2. The committed record re-derives.
  if (!record || record.unreadable) {
    fail(`the committed outage-class record ${FILES.record} is missing or unreadable`);
  } else {
    let summary = null;
    try {
      summary = assertOutageClassRecord(record);
    } catch (error) {
      fail(`the committed record does not re-derive — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (summary) {
      if (summary.hosts !== 6) fail(`the record holds ${summary.hosts} hosts, expected 6`);
      if (summary.outage !== 6) fail(`the record has ${summary.outage} outage hosts, expected 6`);
      if (summary.dead !== 0) fail(`the record has ${summary.dead} dead hosts; the six are an outage`);
      if (summary.originCount !== 1) fail(`the record names ${summary.originCount} origins, expected 1`);
      if (summary.payeeCount !== 1) fail(`the record names ${summary.payeeCount} payees, expected 1`);
      if (summary.first5xxDate !== "2026-12-16") fail(`the record's first-seen 5xx date is ${summary.first5xxDate}, expected 2026-12-16`);
      if (summary.last402Date !== "2026-12-14") fail(`the record's last 402 date is ${summary.last402Date}, expected 2026-12-14`);
      const domains = new Set(record.hosts.map((row) => String(row.host).split(".").slice(-2).join(".")));
      if (domains.size !== 1 || !domains.has("themonexus.com")) fail(`the record's hosts are not all themonexus.com (${[...domains].join(", ")})`);
      if (record.hosts.some((row) => row.origin !== record.origin)) fail("an outage row does not carry the record's origin");
      if (record.hosts.some((row) => row.payee !== record.payee)) fail("an outage row does not carry the record's payee");
      if (latestReprobe(record) === null) fail("the record has no re-probe");
      const sentence = outageSentence(record);
      for (const needle of ["6 themonexus.com hosts", "one origin", "one payee", "outage", "not a dead seller"]) {
        if (!sentence.includes(needle)) fail(`the outage sentence does not state "${needle}"`);
      }
    }

    // 3. The live flag is the latest probe's, and the 12-07 lastCheck does not decide it.
    const rows = classifyOutageRecord(record);
    const terminal = rows.find((row) => row.host === "terminal.themonexus.com");
    if (!terminal) fail("the record does not hold terminal.themonexus.com");
    else {
      if (terminal.observatoryLastCheck?.httpStatus !== 402) fail("terminal's observatory lastCheck is not the recorded 402");
      if (terminal.liveProbeStatus !== 502) fail(`terminal's latest probe status is ${terminal.liveProbeStatus}, expected 502`);
      if (terminal.live !== false) fail("terminal is flagged live from the 12-07 lastCheck instead of the 502 probe");
      if (terminal.liveFrom !== "latest-probe") fail("terminal's live flag does not name the latest probe as its source");
    }
    for (const row of rows) {
      if (row.liveFrom !== "latest-probe") fail(`${row.host}: liveFrom is ${row.liveFrom}`);
      if (row.live && row.liveProbeStatus !== 402) fail(`${row.host}: live without a 402 on the latest probe`);
    }
    const flagSentence = liveFlagSentence(rows);
    if (!flagSentence.includes("terminal.themonexus.com") || !flagSentence.includes("2026-12-07")) {
      fail("the live-flag sentence does not name terminal.themonexus.com and its 12-07 lastCheck");
    }
    if (summarizeOutageClass(rows).dead !== 0) fail("a re-derived row is dead; the measured class is an outage");
  }

  // 4. The page and the console module carry the class.
  if (!pageText) fail(`the liveness page is missing at ${FILES.page}`);
  else {
    if (!pageText.includes("OutageClassSection")) fail("the liveness page does not render the outage class section");
    if (/\bfetch\s*\(/.test(pageText)) fail("the liveness page calls fetch() — it must read the committed record");
  }
  if (!sectionText) fail(`the outage-class section is missing at ${FILES.section}`);
  else {
    if (!sectionText.includes("data-outage-class")) fail("the outage-class section has no data-outage-class marker");
    if (!sectionText.includes("outageLiveFlagSentence")) fail("the outage-class section does not print the live-flag sentence");
    if (!sectionText.includes("data-outage-table")) fail("the outage-class section has no host table");
  }
  if (!libText) fail(`the console outage-class module is missing at ${FILES.lib}`);
  else {
    if (!libText.includes("OUTAGE_THEMONEXUS") || !libText.includes("OUTAGE_STATEMENT")) {
      fail("the console outage-class module does not carry the record or its statement");
    }
    if (!libText.includes('liveFrom: "latest-probe"')) fail("the console module does not mark the live flag as the latest probe's");
  }

  return problems;
}

export function main() {
  const site = loadOutageClassSite();
  if (!site.fixture || !site.record) {
    console.error("outage-class: the fixture or the committed record is unreadable");
    process.exit(2);
  }
  const problems = evaluateOutageClass(site);
  if (problems.length > 0) {
    console.error("outage-class: FAIL");
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const summary = summarizeOutageClass(classifyOutageRecord(site.record));
  console.log(
    `outage-class: ok — ${site.fixture.cases.length} fixture cases; ${summary.hosts} themonexus.com hosts are outage ` +
      `(${summary.dead} dead), one origin ${summary.origins[0]}, one payee ${summary.payees[0]}; ` +
      `first 5xx ${summary.first5xxDate}, last 402 ${summary.last402Date}; terminal's live flag is its 502 probe, not the 12-07 lastCheck`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

#!/usr/bin/env node
/**
 * #1912 / R819 — a live flag is never published without the age of the check behind it.
 *
 * On 12-19 four hosts that were down read `live:true` / `uptime72h:100` because their `checkedAt`
 * was 11-20 or 12-07, and five `live:false` hosts answered 200/403 on 12-22. R819's answer is that
 * the flag is the answer to its last check, not a prediction of the host now.
 *
 * The rule this check enforces:
 *
 *   1. the committed listings capture carries a live flag and at least one `live:true` check older
 *      than 7 days, so the stale rule is exercised by real data rather than only by a fixture;
 *   2. the R819 fixture keeps the four `live:true`/`uptime72h:100` hosts with 11-20/12-07 checks
 *      (each stale) and the five `live:false` counter-examples that answered 200/403;
 *   3. a copy fixture fails when it shows `live` or `uptime72h` without a check date/age, and the
 *      matching dated copy passes;
 *   4. every surface that renders a liveness flag prints the check date/age beside it, and the
 *      market / category cells carry `data-stale-check` and the words "stale check";
 *   5. `uptime72h` is not published anywhere in the console source outside the guards that name it;
 *   6. (#1916 / R878) the fixture carries R878's stale-live numbers (4,353/4,353 stale; 3,029
 *      aged 28–34d, 1,324 aged 7–13d; 96% of a 100-host sample answering; down 4 = 1 5xx + 3
 *      errors) with the 2026-12-23 read date, a live:true 30-day-old check renders
 *      `live (checked 30d ago)`, and a stale check rendered as down/dead fails the rule;
 *   7. a row is down only on a failed probe or a 5xx last check; a stale check with a 2xx/3xx/4xx
 *      last answer stays live-with-age, and the market / category cells render that verdict.
 *
 * Static, offline, committed bytes only.
 *
 *   node scripts/check-liveness-check-age.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const THRESHOLD_DAYS = 7;

export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}/;

export function dateOnly(value) {
  return typeof value === "string" && DATE_ONLY.test(value) ? value.slice(0, 10) : null;
}

export function daysBetween(older, newer) {
  const from = dateOnly(older);
  const to = dateOnly(newer);
  if (from === null || to === null) return null;
  const fromTime = Date.parse(`${from}T00:00:00Z`);
  const toTime = Date.parse(`${to}T00:00:00Z`);
  return Number.isFinite(fromTime) && Number.isFinite(toTime) ? Math.floor((toTime - fromTime) / 86_400_000) : null;
}

/**
 * The same rule as `liveFlag()` in apps/console/src/lib/observatory-freshness.ts. The module is
 * TypeScript and this guard is plain Node, so the definition is kept here and the console test
 * pins both against the same fixture.
 */
export function liveFlagState(live, checkedAt, captureDate, thresholdDays = THRESHOLD_DAYS) {
  const flag = typeof live === "boolean" ? live : null;
  const checkedOn = dateOnly(checkedAt);
  const ageDays = daysBetween(checkedOn, captureDate);
  let state;
  if (flag === null) state = "unflagged";
  else if (checkedOn === null || ageDays === null) state = "undated";
  else if (ageDays > thresholdDays) state = "stale";
  else state = "checked";
  return {
    live: flag,
    checkedOn,
    ageDays,
    state,
    staleLive: flag === true && state === "stale",
    thresholdDays,
  };
}

/**
 * #1916 / R878 — a stale check is a confidence marker, never a down state.
 *
 * The same rule as `livenessVerdict()` in `observatory-freshness.ts`. A row is down only when an
 * independent probe failed or the last check answered 5xx. Staleness is not read here at all: a
 * `live:true` check with a 2xx/3xx/4xx last answer stays live, however old the check is.
 */
export function livenessState(live, checkedAt, captureDate, lastCheck, probe, thresholdDays = THRESHOLD_DAYS) {
  const flag = liveFlagState(live, checkedAt, captureDate, thresholdDays);
  const lastStatus = typeof lastCheck?.httpStatus === "number" ? lastCheck.httpStatus : null;
  const probeStatus = typeof probe?.status === "number" ? probe.status : null;
  const probeFailed = probe?.failed === true || (probeStatus !== null && probeStatus >= 500);
  const lastCheck5xx = lastStatus !== null && lastStatus >= 500;
  const down = probeFailed || lastCheck5xx;
  let state;
  if (down) state = "down";
  else if (flag.live === true) state = "live";
  else if (flag.live === false) state = "not-live";
  else state = "unchecked";
  return {
    ...flag,
    state,
    checkState: flag.state,
    down,
    downReason: down ? (probeFailed ? "probe-failed" : "last-check-5xx") : null,
  };
}

/** `checked 30d ago` — the age phrase the page prints inside `live (…)`. */
export function checkAgeLabel(ageDays) {
  if (ageDays === null || ageDays === undefined) return null;
  if (ageDays === 0) return "checked the same day";
  return ageDays > 0 ? `checked ${ageDays}d ago` : `checked ${-ageDays}d after the capture`;
}

/** The visible label: `live (checked 30d ago)` stays live; only a probe failure or 5xx reads down. */
export function livenessLabel(verdict) {
  if (verdict.state === "down") {
    return `down (${verdict.downReason === "probe-failed" ? "probe failed" : "last check 5xx"})`;
  }
  if (verdict.state === "unchecked") return "no live flag";
  const value = verdict.state === "live" ? "live" : "not live";
  const age = checkAgeLabel(verdict.ageDays);
  return age === null ? `${value} (no check date)` : `${value} (${age})`;
}

/**
 * Refuse copy that turns a stale check into a down/dead host.
 *
 * A stale live row must read `live (checked Nd ago)` (or `live:true … stale check`), never a dead
 * host. This is the copy-level half of the rule; the console renders the real cell in
 * `apps/console/tests/live-check-age.test.ts`.
 */
export function findStaleAsDownCopy(fragment) {
  const raw = String(fragment ?? "");
  const text = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const problems = [];
  if (!text) return problems;
  const negated = /\b(?:not|never|no|isn't|is not|rather than|instead of)\b/i.test(text);
  const reason = /5xx|probe failed|failed probe/i.test(text);
  const staleLiveLabel = /live\s*\(checked\s+\d+d\s+ago\)/i.test(text);
  const deadOrDown = /\b(?:dead|down)\b/i.test(text);
  if (staleLiveLabel && deadOrDown && !negated) {
    problems.push(`a stale live check rendered as a down/dead state: "${text}"`);
  }
  const staleWord = /\bstale\b/i.test(text);
  const deadHost = /\bdead\s+host\b|\bis\s+dead\b|\bhost\s+is\s+dead\b|\bdown\s+host\b|\bis\s+down\b/i.test(text);
  if (staleWord && deadHost && !negated && !reason) {
    problems.push(`a stale check called a dead/down host: "${text}"`);
  }
  const staleAttr = /data-(?:stale-check|check-state)="(?:true|stale)"/i.test(raw);
  const livenessAttr = /data-liveness-state="(?:down|dead)"/i.test(raw);
  if (staleAttr && livenessAttr && !reason) {
    problems.push("a stale check is marked down/dead without a 5xx last check or a failed probe");
  }
  return problems;
}

/**
 * #1923 / R882 — check age is information, not a risk score.
 *
 * R882 probed the two stale cohorts separately: the 1,324 hosts checked on 2026-12-07/08 and the
 * 3,029 checked on 2026-11-20 each measured 3 of 100 down in a 100-host sample. Age therefore has
 * no measured gradient. Refuse copy that turns age into a risk, a ranking key or a filter; the
 * approved sentence ("informational, not a risk score") and `live (checked Nd ago)` pass.
 */
export function findAgeAsRiskCopy(fragment) {
  const text = String(fragment ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const problems = [];
  if (!text) return problems;
  // Strip the approved negations first, so the rest is read for a positive risk claim.
  const scrubbed = text
    .replace(/\b(?:is\s+|are\s+)?(?:not|never|no|isn't|aren't)\s+(?:a\s+)?(?:down|dead)\s+(?:state|host)\b/gi, " ")
    .replace(/\b(?:is\s+|are\s+)?(?:not|never|no|isn't|aren't)\s+(?:a\s+)?risk\s+score\b/gi, " ");
  const patterns = [
    [
      /\bolder\s+(?:checks?|hosts?|check\s+age)\b[^.]{0,70}\b(?:riskier|more\s+risky|more\s+likely|likelier|higher\s+down|more\s+down)\b/i,
      "older checks are not riskier — R882 measured 3 of 100 down in both stale cohorts",
    ],
    [
      /\bstale\s*(?:=|is|means|→|->)\s*(?:likely\s+|probably\s+)?(?:down|dead|risky|riskier)\b/i,
      '"stale = likely down" — a stale check is a confidence marker, not a down state',
    ],
    [
      /\bstale\s+(?:hosts?|checks?|listings?|rows?)\s+(?:are|is|become|became|mean|means)\s+(?:likelier|more\s+likely|probably|more\s+often)\b[^.]{0,30}\b(?:down|dead)\b/i,
      "a stale host is not likelier down — R882 measured 3 of 100 down in both stale cohorts",
    ],
    [
      /\b(?:rank|sort|order)\b[^.]{0,70}\b(?:by\s+(?:check\s+)?age|by\s+checkedat|older\s+(?:first|checks?|hosts?)|stale\s+(?:first|hosts?|checks?|listings?)|checkedat)\b/i,
      "no surface may rank hosts by check age",
    ],
    [
      /\b(?:filter|drop|exclude|remove|hide)\b[^.]{0,50}\b(?:stale\s+(?:hosts?|checks?|listings?|rows?)|by\s+(?:check\s+)?age|older\s+(?:checks?|hosts?))\b/i,
      "stale hosts are not filtered out and check age is not a filter",
    ],
    [/\b(?:age[-\s]based\s+(?:ranking|rank|filter|sort|risk)|risk\s+score)\b/i, "check age is informational, not a risk score"],
    [
      /\b(?:down\s+rate|risk|hazard|probability|likelihood)\b[^.]{0,50}\b(?:by|on|with|rises\s+with)\s+(?:check\s+)?age\b/i,
      "no down rate may be attached to check age",
    ],
  ];
  for (const [pattern, message] of patterns) {
    if (pattern.test(scrubbed)) problems.push(`${message}: "${text}"`);
  }
  return problems;
}

/** The tokens that identify a check-age / stale comparator, never a display date. */
const AGE_ORDER_TOKEN = /\b(?:checkedAt|checkedOn|checkAge|ageDays|ageLabel|stale|staleLive|olderThan)\b/;

/** The full argument span of every `.sort(` / `.filter(` call, with the call index for a line number. */
function callSpans(source, call) {
  const spans = [];
  const re = new RegExp(`\\.${call}\\s*\\(`, "g");
  let match;
  while ((match = re.exec(source))) {
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let end = open;
    for (; end < source.length; end += 1) {
      const character = source[end];
      if (character === "(") depth += 1;
      else if (character === ")") {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
    }
    spans.push({ start: match.index, end, text: source.slice(match.index, end) });
    re.lastIndex = end;
  }
  return spans;
}

/**
 * #1923 / R882 — a sort by check age or a stale/liveness flag is a ranking by age, which R882's
 * equal 3-of-100 rates do not support. The only age ordering allowed is a list of distinct dates
 * for display (`rowDates.sort()`), which names none of these tokens.
 */
export function findAgeRanking(text, file = "(source)") {
  const source = String(text ?? "");
  const problems = [];
  for (const span of callSpans(source, "sort")) {
    if (!AGE_ORDER_TOKEN.test(span.text)) continue;
    const line = source.slice(0, span.start).split("\n").length;
    problems.push(
      `${file}:${line} sorts by check age/liveness — age is informational, not a ranking: ${span.text.replace(/\s+/g, " ").trim().slice(0, 160)}`,
    );
  }
  return problems;
}

/** A filter on check age / staleness in a surface that renders host rows is a risk filter. */
export function findAgeFiltering(text, file = "(source)") {
  const source = String(text ?? "");
  const problems = [];
  for (const span of callSpans(source, "filter")) {
    if (!AGE_ORDER_TOKEN.test(span.text)) continue;
    const line = source.slice(0, span.start).split("\n").length;
    problems.push(
      `${file}:${line} filters hosts by check age/liveness — age is informational, not a filter: ${span.text.replace(/\s+/g, " ").trim().slice(0, 160)}`,
    );
  }
  return problems;
}

/**
 * Find a `live` verdict or `uptime72h` in rendered copy without its check date/age beside it.
 *
 * Exported so the negative self-test can prove the rule bites: an explicit "no check date" or
 * "cannot be aged" is an age statement too, because an undated flag is not silently fresh.
 */
export function findUnagedLiveCopy(fragment) {
  const text = String(fragment ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const problems = [];
  if (!text) return problems;
  if (/\buptime_?72h\b/i.test(text)) {
    problems.push("names uptime72h — it restates the flag (R134) and is never published");
  }
  for (const raw of text.split(/[.\n]+| · /)) {
    const part = raw.trim();
    if (!part) continue;
    const live =
      /\blive\s*:\s*(?:true|false)\b/i.test(part) || /\bnot\s+live\b/i.test(part) || /^live\b/i.test(part);
    if (!live) continue;
    const hasDate = /\b\d{4}-\d{2}-\d{2}\b/.test(part);
    const hasAge = /\b(?:last checked|checked|probed|days? old|d old|same day|no check date|cannot be aged|age not measurable)\b/i.test(
      part,
    );
    if (!hasDate && !hasAge) problems.push(`a live flag with no check age: "${part}"`);
  }
  return problems;
}

const SOURCES = {
  marketSections: {
    file: "apps/console/src/components/board-site/MarketSections.tsx",
    label: "the market live-flag cell",
    requires: [
      "liveFlag(",
      "liveFlagLabel(",
      "liveFlagSentence(",
      "livenessVerdict(",
      "livenessLabel(",
      "data-stale-check",
      "data-checked-at",
      "data-liveness-state",
      "data-check-age-not-risk",
      "stale check",
      "last checked",
    ],
  },
  boardCategories: {
    file: "apps/console/src/components/board-site/BoardCategories.tsx",
    label: "the category live-flag row",
    requires: [
      "liveFlag(",
      "liveFlagLabel(",
      "liveFlagSentence(",
      "livenessVerdict(",
      "livenessLabel(",
      "data-stale-check",
      "data-checked-at",
      "data-liveness-state",
      "data-check-age-not-risk",
      "stale check",
      "last checked",
    ],
  },
  freshness: {
    file: "apps/console/src/lib/observatory-freshness.ts",
    label: "the liveness verdict and label",
    requires: [
      "livenessVerdict(",
      "livenessLabel(",
      "last-check-5xx",
      "probe-failed",
      'state = "down"',
      "informational, not a risk score",
      "STALE_COHORT_EVIDENCE",
      "staleCohortSentence(",
    ],
  },
  outageSection: {
    file: "apps/console/src/components/board-site/OutageClassSection.tsx",
    label: "the outage live-flag cell",
    requires: ["liveProbeAt", "data-live-probed-at"],
  },
  livenessRows: {
    file: "apps/console/src/components/board-site/LivenessHostRows.tsx",
    label: "the liveness state badge",
    requires: ["probeDate", "data-liveness-probe-date"],
  },
  livenessPage: {
    file: "apps/console/src/app/board-site/liveness/page.tsx",
    label: "the liveness page's probe date",
    requires: ["record.probeDate", "LivenessHostRows"],
  },
};

const FIXTURE = "scripts/fixtures/liveness-check-age-2026-12-19.json";
const LISTINGS = "apps/console/src/lib/listings.generated.json";
const CATEGORIES = "apps/console/src/lib/board-categories.generated.json";

/**
 * #1923 / R882 — the market and liveness surfaces audited for an age-based rank/sort/filter. The
 * first five render host rows (so their filters are audited too); the last four produce the order
 * and the copy. `rowDates.sort()` in observatory-freshness is a list of distinct dates, not hosts.
 */
const AGE_AUDIT = [
  "apps/console/src/components/board-site/MarketSections.tsx",
  "apps/console/src/components/board-site/BoardCategories.tsx",
  "apps/console/src/components/board-site/LivenessHostRows.tsx",
  "apps/console/src/components/board-site/OutageClassSection.tsx",
  "apps/console/src/app/board-site/liveness/page.tsx",
  "apps/console/src/lib/observatory-freshness.ts",
  "apps/console/src/lib/listings.ts",
  "apps/console/src/lib/board-model.ts",
  "apps/console/src/lib/market-liveness.ts",
];
const AGE_FILTER_SURFACES = new Set(AGE_AUDIT.slice(0, 5));
const UPTIME_ALLOWED = new Set([
  "apps/console/src/lib/observatory-copy.ts",
  "apps/console/src/lib/observatory-freshness.ts",
  "apps/console/src/lib/listings.ts",
]);

/** Load every input the guard reads; exported so the negative test can mutate one copy. */
export function loadSite(root = ROOT) {
  const read = (relative) => (existsSync(join(root, relative)) ? readFileSync(join(root, relative), "utf8") : null);
  const json = (relative) => {
    const text = read(relative);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { unreadable: true };
    }
  };
  const sources = {};
  for (const [key, surface] of Object.entries(SOURCES)) sources[key] = read(surface.file);
  const ageAudit = {};
  for (const file of AGE_AUDIT) ageAudit[file] = read(file);

  const uptimeFiles = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = readdirSync(join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = join(relative, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".next", "dist", "coverage"].includes(entry.name)) continue;
        walk(next);
      } else if (entry.isFile() && /\.(ts|tsx|mjs|js)$/.test(entry.name)) {
        const text = read(next);
        if (text !== null && /uptime_?72h/i.test(text)) uptimeFiles.push({ path: next, text });
      }
    }
  };
  walk("apps/console/src");

  return {
    root,
    sources,
    ageAudit,
    uptimeFiles,
    listings: json(LISTINGS),
    categories: json(CATEGORIES),
    fixture: json(FIXTURE),
  };
}

/** Failures, as sentences a reader can act on. Pure over one loaded site. */
export function evaluate(site) {
  const problems = [];
  const fail = (message) => problems.push(message);

  /** 1. The committed capture must exercise the stale rule. */
  const listings = site.listings;
  if (!listings || listings.unreadable) {
    fail(`the listings capture ${LISTINGS} is missing or unreadable`);
  } else {
    const captureDate = dateOnly(listings.generatedAt);
    const rows = Array.isArray(listings.listings) ? listings.listings : [];
    if (captureDate === null) fail("the listings capture has no readable generatedAt date");
    if (rows.length === 0) fail("the listings capture has no rows");
    let flagged = 0;
    let stale = 0;
    let staleLive = 0;
    let undated = 0;
    for (const row of rows) {
      if (typeof row?.live !== "boolean") continue;
      flagged += 1;
      const flag = liveFlagState(row.live, row.checkedAt, captureDate);
      if (flag.state === "stale") stale += 1;
      if (flag.staleLive) staleLive += 1;
      if (flag.state === "undated") undated += 1;
    }
    if (flagged === 0) fail("no row carries a live flag — the capture changed shape and this check would pass vacuously");
    if (staleLive === 0) {
      fail(
        `no live:true row is stale against the ${captureDate} capture, so the stale rule is untested by the data ` +
          `(${flagged} flagged rows)`,
      );
    }
    if (stale === 0) fail(`no flagged row has a check older than ${THRESHOLD_DAYS} days against ${captureDate}`);
    if (undated === 0) fail("no flagged row is undated — the explicit no-check-date state is untested");
  }

  /** 2. The 12-19 fixture covers the four stale live rows and the five answering counter-examples. */
  const fixture = site.fixture;
  if (!fixture || fixture.unreadable) {
    fail(`the R819 fixture ${FIXTURE} is missing or unreadable`);
  } else if (fixture.schema !== "paystage-liveness-check-age-fixture/v1") {
    fail(`the R819 fixture has schema ${String(fixture.schema)}, expected paystage-liveness-check-age-fixture/v1`);
  } else {
    const snapshotAt = dateOnly(fixture.snapshotAt);
    if (snapshotAt === null) fail("the R819 fixture has no readable snapshotAt date");
    const liveTrue = Array.isArray(fixture.liveTrueStale) ? fixture.liveTrueStale : [];
    if (liveTrue.length !== 4) fail(`the R819 fixture holds ${liveTrue.length} live:true stale rows, expected 4`);
    const checkedDates = new Set();
    for (const row of liveTrue) {
      const flag = liveFlagState(row?.live, row?.checkedAt, snapshotAt);
      const host = String(row?.host ?? "(no host)");
      if (row?.live !== true) fail(`fixture ${host}: expected live:true`);
      if (row?.uptime72h !== 100) fail(`fixture ${host}: expected uptime72h 100 (the frozen field R819 cites)`);
      if (row?.downOnSnapshot !== true) fail(`fixture ${host}: expected downOnSnapshot true`);
      if (!flag.staleLive || flag.state !== "stale") {
        fail(`fixture ${host}: a live:true check dated ${String(row?.checkedAt ?? "none")} must be stale against ${snapshotAt}`);
      }
      if (flag.ageDays === null || flag.ageDays <= THRESHOLD_DAYS) {
        fail(`fixture ${host}: check age ${String(flag.ageDays)} is not older than ${THRESHOLD_DAYS} days`);
      }
      if (flag.checkedOn !== null) checkedDates.add(flag.checkedOn);
    }
    for (const required of ["2026-11-20", "2026-12-07"]) {
      if (!checkedDates.has(required)) fail(`the R819 fixture has no live:true stale row checked on ${required}`);
    }

    const liveFalse = Array.isArray(fixture.liveFalseCounterExamples) ? fixture.liveFalseCounterExamples : [];
    if (liveFalse.length !== 5) fail(`the R819 fixture holds ${liveFalse.length} live:false counter-examples, expected 5`);
    for (const row of liveFalse) {
      const flag = liveFlagState(row?.live, row?.checkedAt, snapshotAt);
      const host = String(row?.host ?? "(no host)");
      if (row?.live !== false) fail(`fixture ${host}: expected live:false`);
      if (flag.staleLive) fail(`fixture ${host}: a stale check must not become a stale live:true flag`);
      if (row?.probeStatus !== 200 && row?.probeStatus !== 403) {
        fail(`fixture ${host}: the counter-example must answer 200/403, got ${String(row?.probeStatus)}`);
      }
      if (row?.downOnSnapshot !== true) fail(`fixture ${host}: expected downOnSnapshot true`);
    }

    const badCopy = Array.isArray(fixture.badCopy) ? fixture.badCopy : [];
    if (badCopy.length === 0) fail("the R819 fixture has no badCopy cases");
    for (const testCase of badCopy) {
      const found = findUnagedLiveCopy(testCase?.copy);
      if (found.length === 0) fail(`badCopy "${String(testCase?.name)}" did not fail the unaged-live copy rule`);
    }
    const goodCopy = Array.isArray(fixture.goodCopy) ? fixture.goodCopy : [];
    if (goodCopy.length === 0) fail("the R819 fixture has no goodCopy cases");
    for (const testCase of goodCopy) {
      const found = findUnagedLiveCopy(testCase?.copy);
      if (found.length > 0) fail(`goodCopy "${String(testCase?.name)}" failed the unaged-live copy rule: ${found.join("; ")}`);
    }

    /* 2b. #1916 / R878 — the stale confidence rule and the numbers behind it. */
    const r878 = fixture.r878;
    if (!r878 || typeof r878 !== "object") {
      fail("the R878 stale-confidence block is missing from the fixture");
    } else {
      if (r878.readOn !== "2026-12-23") fail(`the R878 read date is ${String(r878.readOn)}, expected 2026-12-23`);
      const expected = {
        rows: 6036,
        liveTrue: 4353,
        liveTrueStaleOver7d: 4353,
        allRowsStaleOver7d: 4883,
        "ageBucketsDays.7-13": 1324,
        "ageBucketsDays.28-34": 3029,
        sample: 100,
        answering: 96,
        down: 4,
        "status.2xx/3xx": 88,
        "status.4xx": 8,
        "status.5xx": 1,
        "status.error": 3,
      };
      const at = (path) => path.split(".").reduce((value, key) => (value == null ? undefined : value[key]), r878);
      for (const [path, value] of Object.entries(expected)) {
        if (at(path) !== value) fail(`the R878 fixture ${path} is ${String(at(path))}, expected ${value}`);
      }
      const buckets = r878.ageBucketsDays ?? {};
      if ((buckets["7-13"] ?? 0) + (buckets["28-34"] ?? 0) !== r878.liveTrueStaleOver7d) {
        fail("the R878 age buckets do not sum to the live:true stale count");
      }
      if (r878.liveTrueStaleOver7d !== r878.liveTrue) {
        fail("the R878 fixture does not say every live:true host is stale");
      }
      const status = r878.status ?? {};
      if ((status["2xx/3xx"] ?? 0) + (status["4xx"] ?? 0) + (status["5xx"] ?? 0) + (status.error ?? 0) !== r878.sample) {
        fail("the R878 sample statuses do not sum to the sample size");
      }
      if ((status["2xx/3xx"] ?? 0) + (status["4xx"] ?? 0) !== r878.answering) {
        fail("the R878 answering count is not the 2xx/3xx + 4xx share of the sample");
      }
      if (r878.sample <= 0 || r878.answering / r878.sample !== 0.96) {
        fail("the R878 sample does not carry the measured 96% answering share");
      }
      if ((status["5xx"] ?? 0) + (status.error ?? 0) !== r878.down) {
        fail("the R878 down count is not the 5xx + error share of the sample");
      }
    }

    /* 2c. #1923 / R882 — the two stale cohorts measured 3 of 100 down each; age is not a risk. */
    const r882 = fixture.r882;
    if (!r882 || typeof r882 !== "object") {
      fail("the R882 stale-cohort block is missing from the fixture");
    } else {
      if (r882.readOn !== "2026-12-23") {
        fail(`the R882 read date is ${String(r882.readOn)}, expected 2026-12-23 (R878's read, which R882 carries as its child)`);
      }
      if (!/R878/i.test(String(r882.readOnNote ?? ""))) {
        fail("the R882 fixture does not say whose read date it carries (R878's 2026-12-23)");
      }
      if (r882.snapshotAt !== "2026-12-19") fail(`the R882 snapshotAt is ${String(r882.snapshotAt)}, expected 2026-12-19`);
      if (r882.probeAt !== "2026-12-22") fail(`the R882 probeAt is ${String(r882.probeAt)}, expected 2026-12-22`);
      const cohorts = Array.isArray(r882.cohorts) ? r882.cohorts : [];
      if (cohorts.length !== 2) fail(`the R882 fixture holds ${cohorts.length} stale cohorts, expected 2`);
      const newer = cohorts.find((cohort) => String(cohort?.label ?? "").includes("12-07"));
      const older = cohorts.find((cohort) => String(cohort?.label ?? "").includes("11-20"));
      if (!newer) fail("the R882 fixture has no 12-07/08 stale cohort");
      if (!older) fail("the R882 fixture has no 11-20 stale cohort");
      const expectedCohort = (cohort, hosts, from, to) => {
        if (!cohort) return;
        if (cohort.hosts !== hosts) fail(`the R882 ${String(cohort.label)} cohort has ${String(cohort.hosts)} hosts, expected ${hosts}`);
        if (cohort.checkedFrom !== from || cohort.checkedTo !== to) {
          fail(`the R882 ${String(cohort.label)} cohort is checked ${String(cohort.checkedFrom)}/${String(cohort.checkedTo)}, expected ${from}/${to}`);
        }
        if (cohort.sample !== 100) fail(`the R882 ${String(cohort.label)} cohort sample is ${String(cohort.sample)}, expected 100`);
        if (cohort.down !== 3) fail(`the R882 ${String(cohort.label)} cohort is ${String(cohort.down)} of ${String(cohort.sample)} down, expected 3 of 100`);
      };
      expectedCohort(newer, 1324, "2026-12-07", "2026-12-08");
      expectedCohort(older, 3029, "2026-11-20", "2026-11-20");
      if (newer && older) {
        if (newer.down / newer.sample !== older.down / older.sample) {
          fail(
            "the R882 fixture puts a different down rate on the two stale cohorts — check age has no measured gradient " +
              `(${String(newer.down)}/${String(newer.sample)} vs ${String(older.down)}/${String(older.sample)})`,
          );
        }
        if (newer.hosts + older.hosts !== r878?.liveTrueStaleOver7d) {
          fail(
            `the R882 cohorts (${String(newer.hosts)} + ${String(older.hosts)}) do not sum to R878's ${String(r878?.liveTrueStaleOver7d)} stale live:true rows`,
          );
        }
      }
      for (const [key, value] of Object.entries(r882)) {
        if (/(?:down.?rate|risk|hazard|probability|likelihood|gradient)/i.test(key) && typeof value === "object") {
          fail(`the R882 fixture carries "${key}" — no down rate may be attached to check age`);
        }
      }
      for (const cohort of cohorts) {
        for (const key of Object.keys(cohort ?? {})) {
          if (/(?:down.?rate|risk|hazard|probability|likelihood|gradient)/i.test(key)) {
            fail(`the R882 ${String(cohort?.label)} cohort carries "${key}" — no down rate may be attached to check age`);
          }
        }
      }
      const samples = Array.isArray(r882.cohortSamples) ? r882.cohortSamples : [];
      if (samples.length !== 2) fail(`the R882 fixture holds ${samples.length} cohort samples, expected 2 (one per stale cohort)`);
      for (const sample of samples) {
        const verdict = livenessState(sample?.live, sample?.checkedAt, sample?.readOn, sample?.lastCheck, sample?.probe);
        if (verdict.state !== "live") fail(`R882 sample ${String(sample?.host)} is ${verdict.state}, expected live`);
        if (verdict.checkState !== "stale") fail(`R882 sample ${String(sample?.host)} check is ${verdict.checkState}, expected stale`);
        const label = livenessLabel(verdict);
        if (label !== sample?.expectLabel) fail(`R882 sample ${String(sample?.host)} label is "${label}", expected "${String(sample?.expectLabel)}"`);
      }
      const labels = new Set(samples.map((sample) => String(sample?.expectLabel ?? "")));
      for (const expected of ["live (checked 16d ago)", "live (checked 33d ago)"]) {
        if (!labels.has(expected)) fail(`the R882 fixture has no cohort sample rendering "${expected}"`);
      }
    }

    for (const [field, label] of [
      ["ageAsRiskCopy", "age-as-risk"],
      ["ageInformationalCopy", "age-informational"],
    ]) {
      const cases = Array.isArray(fixture[field]) ? fixture[field] : [];
      if (cases.length === 0) fail(`the R882 fixture has no ${label} copy cases (${field})`);
      for (const testCase of cases) {
        const found = findAgeAsRiskCopy(testCase?.copy);
        if (field === "ageAsRiskCopy" && found.length === 0) {
          fail(`ageAsRiskCopy "${String(testCase?.name)}" did not fail the age-as-risk rule`);
        }
        if (field === "ageInformationalCopy" && found.length > 0) {
          fail(`ageInformationalCopy "${String(testCase?.name)}" failed the age-as-risk rule: ${found.join("; ")}`);
        }
      }
    }

    const stale30d = fixture.staleLive30d;
    if (!stale30d || typeof stale30d !== "object") {
      fail("the 30-day stale live:true fixture is missing");
    } else {
      const readOn = dateOnly(stale30d.readOn);
      const verdict = livenessState(stale30d.live, stale30d.checkedAt, readOn, stale30d.lastCheck, stale30d.probe);
      if (stale30d.live !== true) fail("the 30-day stale fixture must be live:true");
      if (verdict.state !== "live") fail(`the 30-day stale live:true fixture is ${verdict.state}, expected live`);
      if (verdict.checkState !== "stale") fail("the 30-day stale fixture check is not stale against its read date");
      if (verdict.ageDays !== 30) fail(`the 30-day stale fixture age is ${String(verdict.ageDays)}, expected 30`);
      const label = livenessLabel(verdict);
      if (label !== "live (checked 30d ago)") fail(`the 30-day stale label is "${label}", expected "live (checked 30d ago)"`);
      if (stale30d.expectLabel !== label) fail(`the fixture's stale label expectation "${String(stale30d.expectLabel)}" does not match "${label}"`);
      if (/\b(?:down|dead)\b/i.test(label)) fail("the 30-day stale label calls the host down or dead");
    }

    const livenessCases = Array.isArray(fixture.livenessCases) ? fixture.livenessCases : [];
    if (livenessCases.length === 0) fail("the R878 fixture has no liveness cases for the down rule");
    for (const testCase of livenessCases) {
      const verdict = livenessState(
        testCase?.live,
        testCase?.checkedAt,
        r878?.readOn ?? null,
        testCase?.lastCheck,
        testCase?.probe,
      );
      for (const [key, value] of Object.entries(testCase?.expect ?? {})) {
        if (verdict[key] !== value) {
          fail(`liveness case "${String(testCase?.name)}": expected ${key}=${JSON.stringify(value)}, got ${JSON.stringify(verdict[key])}`);
        }
      }
    }
    const hasCase = (predicate) => livenessCases.some(predicate);
    if (!hasCase((c) => c?.live === true && c?.expect?.state === "live" && c?.expect?.checkState === "stale")) {
      fail("the R878 fixture has no stale live:true case that stays live");
    }
    if (!hasCase((c) => c?.expect?.state === "down" && c?.expect?.downReason === "last-check-5xx")) {
      fail("the R878 fixture has no 5xx last-check case that is down");
    }
    if (!hasCase((c) => c?.live === false && c?.expect?.state === "down")) {
      fail("the R878 fixture has no live:false + 5xx case that is down");
    }
    if (!hasCase((c) => c?.expect?.state === "down" && c?.expect?.downReason === "probe-failed")) {
      fail("the R878 fixture has no failed-probe case that is down");
    }
    const fourXx = livenessCases.some(
      (c) => c?.live === true && c?.expect?.state === "live" && c?.lastCheck?.httpStatus >= 400 && c?.lastCheck?.httpStatus < 500,
    );
    if (!fourXx) fail("the R878 fixture has no stale live:true 4xx last-check case that stays live");
    for (const [band, low, high] of [
      ["2xx", 200, 299],
      ["3xx", 300, 399],
    ]) {
      if (
        !livenessCases.some(
          (c) =>
            c?.live === true &&
            c?.expect?.state === "live" &&
            c?.lastCheck?.httpStatus >= low &&
            c?.lastCheck?.httpStatus <= high,
        )
      ) {
        fail(`the R878 fixture has no stale live:true ${band} last-check case that stays live`);
      }
    }

    const staleAsDown = Array.isArray(fixture.staleAsDownCopy) ? fixture.staleAsDownCopy : [];
    if (staleAsDown.length === 0) fail("the R878 fixture has no stale-as-down copy cases");
    for (const testCase of staleAsDown) {
      if (findStaleAsDownCopy(testCase?.copy).length === 0) {
        fail(`staleAsDownCopy "${String(testCase?.name)}" did not fail the stale-as-down rule`);
      }
    }
    const staleLiveCopy = Array.isArray(fixture.staleLiveCopy) ? fixture.staleLiveCopy : [];
    if (staleLiveCopy.length === 0) fail("the R878 fixture has no stale-live copy cases");
    for (const testCase of staleLiveCopy) {
      const found = findStaleAsDownCopy(testCase?.copy);
      if (found.length > 0) fail(`staleLiveCopy "${String(testCase?.name)}" failed the stale-as-down rule: ${found.join("; ")}`);
    }
  }

  /** 3. Every surface that prints a flag also prints its check date/age. */
  for (const [key, surface] of Object.entries(SOURCES)) {
    const text = site.sources?.[key];
    if (typeof text !== "string" || text.trim() === "") {
      fail(`${surface.label} is missing at ${surface.file}`);
      continue;
    }
    for (const needle of surface.requires) {
      if (!text.includes(needle)) {
        fail(`${surface.label} (${surface.file}) no longer prints "${needle}" beside its check`);
      }
    }
  }

  /** 4. The category artefact must carry checkedAt beside its live flag. */
  const categories = site.categories;
  if (!categories || categories.unreadable) {
    fail(`the category capture ${CATEGORIES} is missing or unreadable`);
  } else {
    const rows = (Array.isArray(categories.categories) ? categories.categories : []).flatMap((category) => category.hosts ?? []);
    if (rows.length === 0) fail("the category capture has no host rows");
    for (const row of rows) {
      if (typeof row?.live !== "boolean") fail(`category row ${String(row?.host)} has no live flag`);
      if (!Object.prototype.hasOwnProperty.call(row, "checkedAt")) {
        fail(`category row ${String(row?.host)} has no checkedAt beside its live flag`);
      }
    }
  }

  /**
   * 4b. #1923 / R882 — no market/liveness surface ranks, sorts or filters hosts by check age or
   * staleness. The audit is static over the files that order the market and liveness rows.
   */
  const ageAudit = site.ageAudit ?? {};
  for (const file of AGE_AUDIT) {
    const text = ageAudit[file];
    if (typeof text !== "string" || text.trim() === "") {
      fail(`the age audit cannot read ${file}`);
      continue;
    }
    for (const problem of findAgeRanking(text, file)) fail(problem);
    if (AGE_FILTER_SURFACES.has(file)) {
      for (const problem of findAgeFiltering(text, file)) fail(problem);
    }
  }

  /** 5. uptime72h is never published outside the guards that name it. */
  const uptimeFiles = Array.isArray(site.uptimeFiles) ? site.uptimeFiles : [];
  for (const entry of uptimeFiles) {
    if (!UPTIME_ALLOWED.has(entry.path)) {
      fail(`${entry.path} mentions uptime72h outside the guard that forbids it`);
    }
  }

  return problems;
}

export function summary(site) {
  const listings = site.listings ?? {};
  const captureDate = dateOnly(listings.generatedAt) ?? "undated";
  const rows = Array.isArray(listings.listings) ? listings.listings : [];
  let flagged = 0;
  let stale = 0;
  let staleLive = 0;
  let undated = 0;
  for (const row of rows) {
    if (typeof row?.live !== "boolean") continue;
    flagged += 1;
    const flag = liveFlagState(row.live, row.checkedAt, captureDate);
    if (flag.state === "stale") stale += 1;
    if (flag.staleLive) staleLive += 1;
    if (flag.state === "undated") undated += 1;
  }
  return (
    `live-check-age: ok — ${flagged} flagged listings against the ${captureDate} capture; ${stale} older than ` +
    `${THRESHOLD_DAYS}d (${staleLive} of them live:true) marked "stale check", ${undated} undated; ` +
    `the R819 fixture's four live:true / five live:false cases and the unaged-copy fixture both pass; ` +
    `R878's 4,353/4,353 stale live:true (3,029 aged 28-34d, 1,324 aged 7-13d) and its 96% answering sample ` +
    `(down 4 = 1 5xx + 3 errors) are in the fixture, read 2026-12-23; the 30-day stale fixture renders ` +
    `"live (checked 30d ago)" and the market/category surfaces keep a stale check a confidence marker, ` +
    `down only on a failed probe or a 5xx last check; R882's two stale cohorts (1,324 checked 12-07/08, 3,029 ` +
    `checked 11-20) each measured 3 of 100 down, read 2026-12-23 — age is informational, not a risk score, and ` +
    `no market/liveness surface ranks or filters hosts by it`
  );
}

export function main() {
  const site = loadSite();
  if (!site.listings || site.listings.unreadable || !site.categories || site.categories.unreadable || !site.fixture || site.fixture.unreadable) {
    console.error("live-check-age: the listings, category or fixture input is unreadable");
    process.exit(2);
  }
  const problems = evaluate(site);
  if (problems.length > 0) {
    console.error("live-check-age: FAIL");
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(summary(site));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

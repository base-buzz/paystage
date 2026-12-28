#!/usr/bin/env node
/**
 * One date, checked in three places: `as_of` is the date we ask for and publish, and
 * `fetched`/`generated` times are metadata that never substitute for it. (#1863, R850)
 *
 *   node scripts/check-as-of-convention.mjs             # repo copies + fixtures
 *   node scripts/check-as-of-convention.mjs --json
 *
 * Why a check and not a sentence: R850 found 21 freshness names in 8 concepts across the stored
 * 402 corpus (R799: fetched/retrieved 73 hosts, generated 52, as-of 66), and the most-declared
 * field is the least informative one. R855 (2026-12-25) measured the 66 as-of hosts: 58 usable
 * dates, 32 datetimes, 20 date-only YYYY-MM-DD values, 2 non-dates (rolling_probes, 2024). The rule only holds if a payload carrying `fetched_at`
 * alone is refused as undated, so this check carries that fixture and asserts the refusal:
 *
 *   1. `@paystage/ask`'s `as-of.ts` names `as_of` as the one field and lists fetched/generated
 *      times as metadata, and `asOfOf` returns null for a payload with metadata alone;
 *   2. the browser copy in `packages/ask/src/browser.ts` reads `as_of` (legacy `presentedAt` alias
 *      only) and never a fetched/generated key;
 *   3. `paystage.provenance`'s schema requires `as_of` and does not admit a fetched/generated key;
 *   4. the intel402 ask response dates name `as_of`, with `generated_at` only as metadata beside it.
 *
 * Static, no network. Exit 0 green · 1 a problem · 2 cannot read.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];
const fail = (message) => problems.push(message);
const read = (rel) => {
  try {
    return readFileSync(join(ROOT, rel), "utf8");
  } catch (error) {
    throw new Error(`cannot read ${rel}: ${error.message}`);
  }
};

const AS = "packages/ask/src/as-of.ts";
const BROWSER = "packages/ask/src/browser.ts";
const PROVENANCE_SCHEMA = "apps/hosted/src/paystage-provenance-1.schema.json";
const ASK_RESPONSE = "apps/hosted/src/intel402-ask.ts";

/* ── 1. the ask package's one-date module ─────────────────────────────────────────────────────── */
const asSource = read(AS);
if (!/export const AS_OF_FIELD = "as_of"/.test(asSource)) fail(`${AS}: does not name as_of as the one date field`);
for (const metadata of ["fetched_at", "generated_at"]) {
  if (!asSource.includes(`"${metadata}"`)) fail(`${AS}: does not list ${metadata} among the metadata fields`);
}
if (!/export function asOfOf\(payload: unknown\): string \| null \{[\s\S]*?\}\n/.test(asSource)) {
  fail(`${AS}: asOfOf is missing`);
}
if (!/export function hasAsOf\(/.test(asSource)) fail(`${AS}: hasAsOf is missing`);

/* ── 2. the browser copy reads as_of and never a metadata key as a date ───────────────────────── */
const browserSource = read(BROWSER);
if (!/input\.as_of \?\? input\.presentedAt/.test(browserSource)) {
  fail(`${BROWSER}: does not read input.as_of (with presentedAt only as the legacy alias)`);
}
for (const metadata of ["fetchedAt", "fetched_at", "generatedAt", "generated_at"]) {
  if (new RegExp(`as_of[^;\\n]*${metadata}|${metadata}[^;\\n]*as_of`).test(browserSource)) {
    fail(`${BROWSER}: lets ${metadata} stand in for as_of`);
  }
}

/* ── 3. the published provenance schema requires as_of, admits no metadata key ─────────────────── */
let schema;
try {
  schema = JSON.parse(read(PROVENANCE_SCHEMA));
} catch (error) {
  fail(`${PROVENANCE_SCHEMA}: not JSON (${error.message})`);
}
if (schema) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (!required.includes("as_of")) fail(`${PROVENANCE_SCHEMA}: required does not include as_of`);
  const properties = Object.keys(schema.properties ?? {});
  for (const metadata of ["fetched_at", "fetchedAt", "generated_at", "generatedAt", "asOf", "at"]) {
    if (properties.includes(metadata)) fail(`${PROVENANCE_SCHEMA}: admits ${metadata}, which must not substitute for as_of`);
  }
  const asOf = schema.properties?.as_of ?? {};
  if (asOf.pattern === undefined) fail(`${PROVENANCE_SCHEMA}: as_of has no ISO-8601 pattern`);
  else {
    const re = new RegExp(asOf.pattern);
    if (!re.test("2026-12-01")) fail(`${PROVENANCE_SCHEMA}: as_of pattern rejects a YYYY-MM-DD date`);
    if (!re.test("2026-11-20T00:00:00.000Z")) fail(`${PROVENANCE_SCHEMA}: as_of pattern rejects a datetime`);
    if (re.test("rolling_probes")) fail(`${PROVENANCE_SCHEMA}: as_of pattern accepts rolling_probes`);
    if (re.test("2024")) fail(`${PROVENANCE_SCHEMA}: as_of pattern accepts 2024`);
  }
}

/* ── 4. the intel402 ask response publishes as_of, with generated_at only beside it ────────────── */
const askSource = read(ASK_RESPONSE);
if (!/as_of: SNAPSHOT\.verifiedOn/.test(askSource)) fail(`${ASK_RESPONSE}: dates do not carry as_of: SNAPSHOT.verifiedOn`);
if (/as_of:\s*SNAPSHOT\.generatedAt/.test(askSource)) fail(`${ASK_RESPONSE}: uses the generation time as as_of`);

/* ── the fixture: metadata alone is not a date ───────────────────────────────────────────────── */
/* Transpile the source (it imports nothing) so the fixture runs without a build. */
const ts = (await import("typescript")).default ?? (await import("typescript"));
const asModule = { exports: {} };
new Function(
  "exports",
  "require",
  "module",
  ts.transpileModule(asSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: AS,
  }).outputText,
)(asModule.exports, () => { throw new Error("as-of.ts must not import anything"); }, asModule);
const { asOfOf, hasAsOf, metadataDates, normaliseAsOf } = asModule.exports;
if (typeof asOfOf !== "function") {
  fail(`${AS}: transpiled module does not export asOfOf`);
} else {
  const fetchedOnly = { fetched_at: "2026-12-01T00:00:00.000Z" };
  const generatedOnly = { generated_at: "2026-12-01T00:00:00.000Z" };
  const dated = { as_of: "2026-12-01", fetched_at: "2026-12-01T00:00:00.000Z" };
  if (hasAsOf(fetchedOnly)) fail("fixture: a payload with fetched_at alone was counted as having a date");
  if (hasAsOf(generatedOnly)) fail("fixture: a payload with generated_at alone was counted as having a date");
  if (asOfOf(dated) !== "2026-12-01") fail("fixture: a payload with as_of did not yield it");
  if (Object.keys(metadataDates(dated)).length !== 1) fail("fixture: metadata beside as_of was not kept separately");
  if (typeof normaliseAsOf !== "function") {
    fail(`${AS}: normaliseAsOf is missing`);
  } else {
    const fromDatetime = normaliseAsOf("2026-11-20T00:00:00.000Z");
    if (fromDatetime?.value !== "2026-11-20" || fromDatetime?.rawShape !== "iso-datetime-utc") {
      fail(`fixture: an ISO datetime did not truncate to its UTC date and name its raw shape (${JSON.stringify(fromDatetime)})`);
    }
    const fromLateDatetime = normaliseAsOf("2026-12-01T23:59:59.999Z");
    if (fromLateDatetime?.value !== "2026-12-01") {
      fail(`fixture: 2026-12-01T23:59:59.999Z was not truncated to 2026-12-01 (${JSON.stringify(fromLateDatetime)})`);
    }
    const fromDate = normaliseAsOf("2026-10-14");
    if (fromDate?.value !== "2026-10-14" || fromDate?.rawShape !== "date") {
      fail(`fixture: a date-only value did not stay a date with the "date" raw shape (${JSON.stringify(fromDate)})`);
    }
    const fromOffset = normaliseAsOf("2026-12-01T00:30:00+13:00");
    if (fromOffset?.value !== "2026-11-30" || fromOffset?.rawShape !== "iso-datetime-offset") {
      fail(`fixture: an offset datetime did not convert to its UTC date and name its raw shape (${JSON.stringify(fromOffset)})`);
    }
    for (const bad of ["rolling_probes", "2024", "1791884931", "2026-13-01", "2026-02-30"]) {
      if (normaliseAsOf(bad) !== null) fail(`fixture: ${JSON.stringify(bad)} was accepted as an as_of date`);
    }
  }
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
} else if (problems.length > 0) {
  console.error("as-of-convention: a copy lets a fetch or generation time stand in for as_of");
  for (const problem of problems) console.error(`  - ${problem}`);
} else {
  console.log("as-of-convention: ok — as_of is the one date in the ask, paystage.provenance and the intel402 ask; fetched/generated stay metadata, and a fetched_at-only fixture is undated");
}
process.exit(problems.length === 0 ? 0 : 1);

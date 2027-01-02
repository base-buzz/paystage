#!/usr/bin/env node
/**
 * A hardcoded near-future date in a test fixture is a fuse, not a fixture.
 *
 * On 2027-01-01T00:00Z `apps/hosted/tests/intel402-pass.test.ts` had `expiresAt: "2027-01-01T00:00:00.000Z"` as its
 * *live* pass default. That timestamp passed 28 minutes after the last merge on main, and from that minute the
 * middleware refused every default pass as `pass_expired` before any cap or allowlist rule could run — seven
 * assertions failed with a calendar rather than a regression, and main could not be pushed. The fix was to compute
 * the expiry from the run; this is the guard, so the next one is caught 90 days before it goes off instead of on the
 * morning it does.
 *
 *   node scripts/check-fixture-dates.mjs
 *   node scripts/check-fixture-dates.mjs --at 2027-04-01T00:00:00.000Z --horizon-days 30
 *   node scripts/check-fixture-dates.mjs --root <dir>
 *
 * The rule: no hardcoded ISO-8601 timestamp in any `*.ts` file under `apps/hosted/tests` may fall inside the next N days
 * (default 90). A literal that is already in the past is not flagged: it cannot start failing later, and a fixture
 * that has passed already fails the suite that owns it — which is exactly how this one was found. A future literal
 * is the only kind that sits quietly and then detonates, so that is the kind the check refuses.
 *
 * What to do instead of bumping the year (which is the same bug with a longer fuse):
 *   - compute from the run — `new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()`; or
 *   - compute from a fixture that already pins its own clock — `new Date(PINNED_NOW.getTime() + 86_400_000).toISOString()`;
 *   - or use a date far outside the horizon when the scenario genuinely needs a fixed far-future date.
 * The expired-pass case (`expiresAt: "2020-01-01T00:00:00.000Z"`) stays a literal on purpose: there the past date is
 * the scenario, not a stand-in for "live".
 *
 * Scope: test sources only. The JSON files under `apps/hosted/tests/fixtures/` are quoted source records (a GLEIF
 * `nextRenewalDate`, a measured snapshot `publishDate`); their dates are data whose value is asserted, not a
 * deadline the suite compares to the run date, and the tests that read them inject their own clock. Scanning them
 * would fail legitimate third-party records.
 *
 * Exit 0 no future-dated fixture inside the horizon · 1 at least one (each printed with file:line) · 2 a path or
 * argument cannot be read (an unreadable suite must not read as "clean").
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_HORIZON_DAYS = 90;
const TESTS_RELATIVE = join("apps", "hosted", "tests");
const MS_PER_DAY = 86_400_000;

const argv = process.argv.slice(2);
function flag(name) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
}

function die(message) {
  console.error(`check-fixture-dates: ${message}`);
  process.exit(2);
}

const root = resolve(flag("root") ?? REPO_ROOT);
const testsDir = join(root, TESTS_RELATIVE);
if (!existsSync(testsDir) || !statSync(testsDir).isDirectory()) {
  die(`no test directory at ${TESTS_RELATIVE} under ${root} — refusing to report a clean scan for a tree it never read`);
}

const at = flag("at") ?? null;
const now = at === null ? new Date() : new Date(at);
if (!Number.isFinite(now.getTime())) die(`--at is not an ISO timestamp this check can read: ${at}`);

const horizonArg = flag("horizon-days") ?? String(DEFAULT_HORIZON_DAYS);
const horizonDays = Number(horizonArg);
if (!Number.isFinite(horizonDays) || horizonDays < 0) die(`--horizon-days must be a non-negative number, got ${horizonArg}`);
const horizonEnd = now.getTime() + horizonDays * MS_PER_DAY;

/** Every `*.ts` file under the tests directory, recursively. */
function testFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...testFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/**
 * Replace comments with spaces, keeping every newline and every string literal intact, so a date mentioned in prose
 * ("measured 2026-11-25") is not mistaken for a fixture. A `//` inside a string is a string, not a comment.
 */
function stripComments(source) {
  let out = "";
  let state = "code"; // code | line | block | string | template
  let quote = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "line") {
      if (ch === "\n") { state = "code"; out += ch; } else out += " ";
      continue;
    }
    if (state === "block") {
      if (ch === "*" && next === "/") { out += "  "; i += 1; state = "code"; continue; }
      out += ch === "\n" ? "\n" : " ";
      continue;
    }
    if (state === "string" || state === "template") {
      out += ch;
      if (ch === "\\") { if (next !== undefined) { out += next; i += 1; } continue; }
      if (state === "string" && ch === quote) state = "code";
      else if (state === "template" && ch === "`") state = "code";
      continue;
    }
    if (ch === "/" && next === "/") { state = "line"; out += "  "; i += 1; continue; }
    if (ch === "/" && next === "*") { state = "block"; out += "  "; i += 1; continue; }
    if (ch === '"' || ch === "'") { state = "string"; quote = ch; out += ch; continue; }
    if (ch === "`") { state = "template"; out += ch; continue; }
    out += ch;
  }
  return out;
}

/**
 * The timestamp candidates in one test file.
 *
 * Anchored by hand rather than with a lookbehind so the same expression reads clearly in every Node the repo supports.
 */
function timestampCandidates(text) {
  const candidates = [];
  const pattern = /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/g;
  for (const match of text.matchAll(pattern)) {
    // Reject a suffix that continues a longer token (e.g. "12027-01-01" or "...Z9").
    const before = match.index > 0 ? text[match.index - 1] : "";
    const after = text[match.index + match[0].length] ?? "";
    if (/[0-9]/.test(before) || /[0-9]/.test(after) || /[A-Za-z]/.test(after)) continue;
    candidates.push({ raw: match[0], index: match.index });
  }
  return candidates;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

const violations = [];
let filesScanned = 0;
let timestampsScanned = 0;

for (const file of testFiles(testsDir)) {
  filesScanned += 1;
  const source = readFileSync(file, "utf8");
  const stripped = stripComments(source);
  for (const candidate of timestampCandidates(stripped)) {
    const withZone = candidate.raw.includes("T") || candidate.raw.includes(" ")
      ? candidate.raw.replace(" ", "T")
      : `${candidate.raw}T00:00:00Z`;
    const zoned = /Z|[+-]\d{2}:\d{2}|[+-]\d{2}$/.test(withZone) ? withZone : `${withZone}Z`;
    const parsed = new Date(zoned);
    if (!Number.isFinite(parsed.getTime())) continue;
    timestampsScanned += 1;
    const ms = parsed.getTime();
    if (ms <= now.getTime() || ms > horizonEnd) continue;
    const days = Math.ceil((ms - now.getTime()) / MS_PER_DAY);
    violations.push({
      file: relative(root, file),
      line: lineOf(stripped, candidate.index),
      raw: candidate.raw,
      days,
      at: parsed.toISOString(),
    });
  }
}

if (violations.length > 0) {
  for (const violation of violations) {
    console.error(
      `  ${violation.file}:${violation.line}: ${violation.raw} passes in ${violation.days} day(s) (${violation.at}); ` +
        `inside the ${horizonDays}-day horizon from ${now.toISOString()}`,
    );
  }
  console.error(
    `check-fixture-dates: FAIL — ${violations.length} future-dated fixture timestamp(s) in ${TESTS_RELATIVE}; ` +
      `compute the date from the run or from a pinned clock instead of hardcoding a near future`,
  );
  process.exit(1);
}

console.log(
  `check-fixture-dates: ok — ${filesScanned} test file(s), ${timestampsScanned} hardcoded timestamp(s), ` +
    `none inside the ${horizonDays}-day horizon from ${now.toISOString()}`,
);
process.exit(0);

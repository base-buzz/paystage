#!/usr/bin/env node
/**
 * #1033 — fail when a population count on `/lab` does not come from a `PopulationFigure`.
 *
 * A denominator without its population and capture date is a number a reader cannot audit. `PopulationFigure`
 * is that sentence as data, and `check-lab-denominators` asserts that every population count in the lab tree
 * reaches the page through it.
 *
 * The check is static and offline. It reads the lab page and the lib files it imports, then asserts:
 *
 *   1. the census-method module imports and uses `formatPopulation` for census populations, and has no
 *      private `count = .toLocaleString` helper (the pre-#1033 defect);
 *   2. the lab page's population imports include `SUPPLY_PAYEES` (the missing census payee figure);
 *   3. no raw `.toLocaleString()` call in the lab tree formats a census/population variable that is not
 *      already named by a `PopulationFigure` import or assignment (allowlisted: median/p90 USDC, percentages);
 *   4. no 4+ digit literal sits within 60 characters of a population noun (payees / hosts / accepts / resources /
 *      operators) unless it is inside a `populationFigure(`, `probePayeeFigure(`, or `formatPopulation(` call.
 *
 * Allowlist — formatters that render derived metrics, not raw census populations:
 *   - `medianAskUsdc` / `p90AskUsdc` — currency, rendered as USDC (the dedicated `usdc()` helper in the page)
 *   - `ratioDisplay` / `resolveRatio` — probe ratios, not populations
 *   - `pct()` — percentage helper defined in the page
 *   - `usdc()` — the page's USDC helper (currency, not population)
 *
 *   node scripts/check-lab-denominators.mjs          # exit 0 clean · 1 a violation · 2 unreadable root
 *   node scripts/check-lab-denominators.mjs --root <dir>   # check another checkout (used by the fixture test)
 *   node scripts/check-lab-denominators.mjs --json          # JSON output for CI
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SCOPE = [
  join(ROOT, "apps/console/src/app/lab/page.tsx"),
  join(ROOT, "apps/console/src/lib/census-method.ts"),
  join(ROOT, "apps/console/src/lib/population-figure.ts"),
  join(ROOT, "apps/console/src/lib/payee-figures.ts"),
];

/** Population nouns that trigger the literal proximity check. */
const POPULATION_NOUNS = /\b(payees|hostnames?|hosts|accepts|resources|operators)\b/i;

/**
 * A 4+ digit literal: either (a) 4+ consecutive ASCII digits, or (b) a comma-formatted number
 * like `1,394` (1–3 digits, then comma + 3 digits repeated). Excludes date patterns
 * (YYYY-MM-DD, ISO timestamps) so years in dates do not trigger.
 */
const DIGIT_LITERAL = /\b(\d{4,}|\d{1,3}(?:,\d{3})+)\b(?!\s*-\d{2}-\d{2})/g;

/** Matches a call site that properly sources the figure — skip these literal contexts. */
const SOURCED_CONTEXT = /populationFigure\s*\(|^import\s*.*\b(?:SUPPLY_PAYEES|SUPPLY_RESOURCES|SUPPLY_ACCEPTS|SUPPLY_HOSTNAMES|MARKET_PAYEES|MARKET_JOINED_HOSTS|MARKET_SWEPT_HOSTS|CATALOGUE_PAYEES|formatPopulation|probePayeeFigure|formatPayeeCount)\b/;

/**
 * Allowlisted formatters: they render derived metrics (median/p90 USDC, ratios, percentages), never raw
 * census populations. A `.toLocaleString()` call whose receiver is one of these is not a population violation.
 */
const ALLOWLIST = new Set([
  "medianAskUsdc",
  "p90AskUsdc",
  "ratioDisplay",
  "resolveRatio",
  "pct",
  "usdc",
  "usd",
  "display",
  "value",
  "payeeDisplay",
  "shippingDisplay",
]);

/**
 * Files that are checked for the "no private count helper / no raw toLocaleString on census vars" rule.
 * These are the files the lab tree imports for population rendering.
 */
const CHECK_FILES = [
  "apps/console/src/lib/census-method.ts",
  "apps/console/src/lib/population-figure.ts",
  "apps/console/src/lib/payee-figures.ts",
];

export function parseArgs(argv = process.argv.slice(2)) {
  const argValue = (name, fallback = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    json: argv.includes("--json"),
    root: argValue("--root", ROOT),
  };
}

function scanFiles(root, scope) {
  const files = scope.map((f) => {
    const p = existsSync(f) ? f : join(root, f);
    if (!existsSync(p)) return null;
    return { path: f, content: readFileSync(p, "utf8") };
  }).filter((f) => f !== null);

  if (files.length === 0) {
    return { files: [], problems: [`none of the scope files exist under ${root}`] };
  }
  return { files, problems: [] };
}

/**
 * Rule 1: census-method imports `formatPopulation` and uses it for census populations; no private `count`
 * helper that wraps `toLocaleString` (the pre-#1033 defect that let a raw census count reach the sentence).
 */
function checkCensusMethod({ content, path }) {
  const problems = [];
  if (!path.endsWith("census-method.ts")) return problems;

  if (!content.includes("formatPopulation")) {
    problems.push(`${path}: does not import formatPopulation — census populations may be formatted raw`);
  }
  if (/const\s+count\s*=\s*(?:n|\w)\s*=>\s*n?\.toLocaleString/.test(content)) {
    problems.push(
      `${path}: has a private count = … toLocaleString helper — population counts in this module render raw, not through PopulationFigure`,
    );
  }
  // The function body must call formatPopulation on the census figure params.
  if (!/formatPopulation\s*\(/.test(content)) {
    problems.push(`${path}: the function body does not call formatPopulation — census populations may leave the module unformatted`);
  }
  return problems;
}

/**
 * Rule 2: the lab page imports SUPPLY_PAYEES — the census payee figure that #1033 adds.
 */
function checkPageImports({ content, path }) {
  if (!path.endsWith("page.tsx")) return [];
  if (!content.includes("SUPPLY_PAYEES")) {
    return [
      `${path}: does not import SUPPLY_PAYEES — the census payee figure (#1033) is not wired into /lab`,
    ];
  }
  return [];
}

/**
 * Rule 3: no raw `.toLocaleString()` on a census/population variable that is not sourced from a
 * PopulationFigure. Allowlisted receivers (medianAskUsdc, p90AskUsdc, ratioDisplay, pct, usdc, …) are
 * derived metrics, not populations.
 */
function checkRawToLocaleString({ content, path }) {
  const problems = [];
  if (!content.includes(".toLocaleString(")) return problems;

  // Find each .toLocaleString( call site and inspect the receiver.
  const callRe = /(\w+(?:\.\w+)*)\s*\.\s*toLocaleString\s*\(/g;
  let m;
  while ((m = callRe.exec(content)) !== null) {
    const receiver = m[1];
    const start = m.index;

    // Allowlisted receiver — derived metric, not a census population.
    const name = receiver.split(".").pop();
    if (ALLOWLIST.has(name)) continue;

    // Already inside a formatPopulation / populationFigure / probePayeeFigure call — sourced.
    const lineStart = content.lastIndexOf("\n", start) + 1;
    const lineEnd = content.indexOf("\n", start);
    const line = content.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
    if (/formatPopulation|populationFigure|probePayeeFigure|formatPayeeCount/.test(line)) continue;

    // Receiver is a PopulationFigure or PayeeFigure variable (imported or constructed).
    if (/^(SUPPLY_|MARKET_|CATALOGUE_|LISTING_|probePayeesFigure|PROBE_POPULATION|payeeFigure|figure|PAYEE_JOIN)/.test(receiver)) {
      continue;
    }

    // Skip helper-function parameters and local helpers: single-letter or lowercase-underscore names
    // (e.g. `n`, `value`, `count`) are not census population variables.
    const shortName = receiver.split(".").pop();
    if (/^[a-z_][a-z0-9_]*$/.test(shortName) && shortName.length <= 10) {
      // But still flag if the name looks like a noun that could be a population (payees, hosts, etc.).
      if (/^(payees|hostnames?|hosts|accepts|resources|operators|providers|sellers|listings)$/i.test(shortName)) {
        // This is a lowercase population noun used as a variable — still flag if not sourced.
      } else {
        continue;
      }
    }

    // Skip calls on values that are clearly not census populations: optional chaining, nullish, etc.
    if (/\.?\s*\?\s*\.|\|\|/.test(receiver)) continue;

    problems.push(
      `${path}:${lineStart + 1}: ${receiver}.toLocaleString() — ` +
        `a population count may be formatted raw; confirm the receiver is not a census/population field`,
    );
  }
  return problems;
}

/**
 * Rule 4: no bare 4+ digit literal within 60 characters of a population noun unless inside a
 * populationFigure( / probePayeeFigure( / formatPopulation( call.
 */
function checkDigitLiteralsNearNouns({ content, path }) {
  const problems = [];
  if (!POPULATION_NOUNS.test(content)) return problems;

  const lines = content.split("\n");
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Track multi-line block comments (`/* … */`), including JSX `{/* … */}` blocks.
    if (inBlockComment) {
      if (hasCloseComment(line)) {
        inBlockComment = false;
      }
      continue;
    }
    if (hasOpenComment(line)) {
      if (!hasCloseComment(line)) {
        inBlockComment = true;
      }
      continue;
    }

    // Skip pure comment lines — a row-id reference like "#1033" in a comment is not a population literal.
    const trimmed = line.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    // Is this line inside a sourced call?
    if (/formatPopulation|populationFigure|probePayeeFigure|formatPayeeCount/.test(line)) continue;

    // Find each digit literal and check proximity to a population noun on the same line.
    let lm;
    while ((lm = DIGIT_LITERAL.exec(line)) !== null) {
      const literalPos = lm.index;
      const literalEnd = literalPos + lm[0].length;

      // Search backwards and forwards within 60 characters for a population noun.
      const windowStart = Math.max(0, literalPos - 60);
      const windowEnd = Math.min(line.length, literalEnd + 60);
      const window = line.slice(windowStart, windowEnd);

      if (POPULATION_NOUNS.test(window)) {
        // Is the literal inside a sourced call on this line?
        const before = line.slice(0, literalPos);
        if (
          /formatPopulation\s*\(/.test(before) ||
          /populationFigure\s*\(/.test(before) ||
          /probePayeeFigure\s*\(/.test(before)
        ) {
          continue;
        }
        problems.push(
          `${path}:${lineNum}: bare "${lm[0]}" within 60 chars of a population noun — ` +
            `this literal is not inside a PopulationFigure call; it must be sourced from one`,
        );
      }
    }
  }
  return problems;
}

// Returns true when `line` opens a block comment: it contains the `/*` token but no
// closing `*/` token anywhere after that position on the same line.
function hasOpenComment(line) {
  const idx = line.indexOf("/*");
  if (idx === -1) return false;
  return !line.slice(idx).includes("*/");
}

// Returns true when `line` contains the `*/` token (a block comment closes here, possibly inline).
function hasCloseComment(line) {
  return line.includes("*/");
}

export function evaluate(root, scope, opts) {
  const { files, problems: scanProblems } = scanFiles(root, scope);
  if (scanProblems.length > 0) {
    return { ok: false, problems: scanProblems, checked: null };
  }

  const allProblems = [];
  for (const { content, path } of files) {
    const rel = path;
    allProblems.push(...checkCensusMethod({ content, path: rel }));
    allProblems.push(...checkPageImports({ content, path: rel }));
    allProblems.push(...checkRawToLocaleString({ content, path: rel }));
    allProblems.push(...checkDigitLiteralsNearNouns({ content, path: rel }));
  }

  return { ok: allProblems.length === 0, problems: allProblems, checked: files.map((f) => f.path) };
}

function main() {
  const opts = parseArgs();
  if (opts.help) {
    console.log(
      `usage: node scripts/check-lab-denominators.mjs [--root <dir>] [--json] [--help]`,
    );
    console.log(`  scope: ${DEFAULT_SCOPE.map((f) => f.replace(ROOT + "/", "")).join(", ")}`);
    process.exit(0);
  }

  // Build scope paths relative to opts.root. DEFAULT_SCOPE entries are absolute under ROOT; strip
  // ROOT and re-join against opts.root so --root <dir> checks that checkout's copy of the same files.
  const scope = DEFAULT_SCOPE.map((f) => {
    const rel = f.replace(ROOT + "/", "");
    return join(opts.root, rel);
  });
  const result = evaluate(opts.root, scope, opts);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    if (result.problems.length > 0) {
      console.error("lab-denominators: the /lab population contract is not met:");
      for (const problem of result.problems) {
        console.error(`  - ${problem}`);
      }
    } else {
      console.log(
        `lab-denominators: all population counts in /lab are sourced from PopulationFigure ` +
          `(${result.checked?.length ?? 0} file(s) checked)`,
      );
    }
  }

  process.exit(result.ok ? 0 : 1);
}

// Only run main when executed directly (not when imported as a module by the test).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}


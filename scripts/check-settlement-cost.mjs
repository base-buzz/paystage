#!/usr/bin/env node
/**
 * #1196: a per-settlement cost is a dated third-party observation, never an undated constant.
 *
 * The stale figure this row was filed for was `$0.00124` (PayAI, read 2026-12-07). It is not wrong as a
 * 2026-12-07 observation — it is wrong the moment a page prints it as if it were today's rate, or prints
 * it without the date at all. The facilitator-cost block (#1097) computes a fresher figure from fetched
 * inputs; this guard is for the **surfaces that block did not touch**.
 *
 * What it refuses:
 *
 *   1. a scan-root source file that quotes a settlement figure (the canonical figure, its breakeven, or
 *      the generated block's computed fee) without either importing the dated module or printing its own
 *      read date + source beside the figure;
 *   2. a canonical module that stops printing `readOn` in the note beside the price — the date may not
 *      live only in a footnote that a table cell or a share card never carries;
 *   3. a canonical module and its source JSON whose read dates disagree, or that have no valid date,
 *      HTTPS source URL or quoted sentence;
 *   4. a known quoting surface that drops its settlement-cost wiring.
 *
 *   node scripts/check-settlement-cost.mjs   # exit 0 clean · 1 a page quotes an undated fee · 2 a source is unreadable
 *
 * The check is static and offline: it reads committed source, never a provider. `scanText` is exported so
 * `check-settlement-cost.test.mjs` can prove both sides with fixtures.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const CANONICAL = "apps/console/src/lib/settlement-cost.ts";
export const SOURCE = "apps/console/src/lib/settlement-cost.source.json";
export const GENERATED = "apps/console/src/lib/facilitator-costs.generated.json";

/** The rendered surfaces this repo owns. A page outside this list is still scanned if it quotes a fee. */
export const SCAN_ROOTS = [
  "apps/console/src",
  "apps/hosted/src",
  "apps/intel402",
  "apps/vouchguard",
  "README.md",
];

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".html", ".md", ".mdx"]);

/**
 * The pages/components that render a per-settlement figure today. Each must keep its canonical wiring;
 * a page that starts quoting its own copy is caught by `scanText`, and one that silently drops the note
 * is caught here.
 */
export const QUOTING_SURFACES = [
  "apps/console/src/components/DirectoryTable.tsx",
  "apps/console/src/app/price-index/page.tsx",
  "apps/console/src/app/board-site/seller/[address]/page.tsx",
  "apps/console/src/app/compare/prices/page.tsx",
  "apps/console/src/components/PricedHostsTable.tsx",
  "apps/console/src/components/HumanServicesPricingSection.tsx",
  "apps/console/src/components/SettlementCostSource.tsx",
  "apps/console/src/lib/board-model.ts",
  "apps/console/src/lib/human-services.ts",
];

const WIRED = /settlement-cost|SETTLEMENT_COST|settlementCostSourceLine|settlementCostUsdLabel/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_IN_TEXT = /\b20\d{2}-\d{2}-\d{2}\b/;
const PROVENANCE_IN_TEXT = /(?:\bread\b|\bobserved\b|\bmeasured\b|\bseen\b|\bsource\b|PayAI|payai\.network|facilitator|https?:\/\/)/i;

export function isIsoDate(value) {
  return typeof value === "string" && ISO_DATE.test(value);
}

/**
 * Remove comments while preserving length and line breaks, so a figure in a comment is not a claim and a
 * reported line number still points at the source line. Strings and template literals are left intact.
 */
export function stripComments(text) {
  let out = "";
  let state = "code";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        out += "  ";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block";
        out += "  ";
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        state = ch === "'" ? "single" : ch === '"' ? "double" : "template";
        out += ch;
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (state === "line") {
      out += ch === "\n" ? "\n" : " ";
      if (ch === "\n") state = "code";
      i += 1;
      continue;
    }
    if (state === "block") {
      if (ch === "*" && next === "/") {
        state = "code";
        out += "  ";
        i += 2;
        continue;
      }
      out += ch === "\n" ? "\n" : " ";
      i += 1;
      continue;
    }
    // A quoted string or template literal: keep it verbatim, including a `${...}` in a template.
    if (ch === "\\") {
      out += ch + (next ?? "");
      i += 2;
      continue;
    }
    if ((state === "single" && ch === "'") || (state === "double" && ch === '"') || (state === "template" && ch === "`")) {
      state = "code";
    }
    out += ch;
    i += 1;
  }
  return out;
}

function addValueLabels(labels, value) {
  if (!Number.isFinite(value) || value <= 0) return;
  const add = (text) => {
    labels.add(`$${text}`);
    labels.add(text);
  };
  add(String(value));
  for (const digits of [5, 6]) {
    add(value.toFixed(digits).replace(/0+$/, "").replace(/\.$/, ""));
  }
}

/** The figures a page may not type undated: the canonical fee/breakeven, plus the generated block's fee. */
export function figureLabels(source, generated = null) {
  const labels = new Set();
  if (source && typeof source === "object") {
    addValueLabels(labels, Number(source.usdPerPayment));
    addValueLabels(labels, Number(source.breakevenUsd));
  }
  if (generated && typeof generated === "object") {
    const p50 = Number(generated.gas?.p50Wei);
    const gas = Number(generated.gasPerSettlement?.value);
    const ethUsd = Number(generated.ethUsd?.value);
    const multiplier = Number(generated.feeFormula?.gasMultiplier);
    if ([p50, gas, ethUsd, multiplier].every((value) => Number.isFinite(value) && value > 0)) {
      addValueLabels(labels, (p50 * gas * ethUsd * multiplier) / 1e18);
    }
  }
  return [...labels].sort((a, b) => b.length - a.length);
}

function labelPattern(label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A `$` label is matched as written; a bare number must not be part of a longer number.
  return label.startsWith("$")
    ? new RegExp(`${escaped}(?!\\d)`, "g")
    : new RegExp(`(?<![\\d.])${escaped}(?!\\d)`, "g");
}

export function isCanonicalFile(file) {
  const normalized = relative(ROOT, resolve(ROOT, file)).split("\\").join("/");
  return normalized === CANONICAL || normalized === SOURCE || normalized === GENERATED;
}

function datedObservation(window) {
  return DATE_IN_TEXT.test(window) && PROVENANCE_IN_TEXT.test(window);
}

/** Problems in one source file. `file` is a repo-relative path; canonical files are exempt. */
export function scanText(text, file, labels = figureLabels(readSource())) {
  if (isCanonicalFile(file)) return [];
  const code = stripComments(text);
  const matches = [];
  for (const label of labels) {
    const pattern = labelPattern(label);
    let match;
    while ((match = pattern.exec(code)) !== null) {
      matches.push({ start: match.index, end: match.index + match[0].length, label });
    }
  }
  /**
   * The figure can change without the canonical files changing (a page that copies a newer provider quote, a
   * hand-rolled note). Any sentence that states a per-settlement dollar amount is held to the same date rule.
   */
  const generic = /(?:settles? for|per payment|per settlement)[^.\n]{0,80}\$0\.\d+/gi;
  let sentence;
  while ((sentence = generic.exec(code)) !== null) {
    matches.push({ start: sentence.index, end: sentence.index + sentence[0].length, label: sentence[0].trim() });
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const match of matches) {
    if (kept.some((seen) => match.start >= seen.start && match.start < seen.end)) continue;
    kept.push(match);
  }
  const problems = [];
  for (const match of kept) {
    const window = code.slice(Math.max(0, match.start - 240), Math.min(code.length, match.end + 240));
    if (datedObservation(window)) continue;
    const line = code.slice(0, match.start).split("\n").length;
    problems.push(
      `${file}:${line}: quotes ${match.label} with no read date and source beside it ` +
        `(expected the dated module, or "read YYYY-MM-DD" plus the source in the same passage)`,
    );
  }
  return problems;
}

/** Extract a function body by brace matching, ignoring braces inside strings/templates. */
export function functionBody(text, name) {
  const marker = `function ${name}(`;
  const start = text.indexOf(marker);
  if (start === -1) return null;
  const open = text.indexOf("{", start);
  if (open === -1) return null;
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return null;
}

/** The canonical module must carry a dated observation *beside the figure*, not only in a footnote. */
export function checkCanonical(tsText, sourceJson) {
  const problems = [];
  const tsReadOn = tsText.match(/readOn:\s*"([^"]+)"/)?.[1];
  if (!isIsoDate(tsReadOn)) problems.push(`${CANONICAL}: readOn is not a YYYY-MM-DD date`);
  if (!sourceJson || typeof sourceJson !== "object") {
    problems.push(`${SOURCE}: the JSON is not an object`);
    return problems;
  }
  if (!isIsoDate(sourceJson.readOn)) problems.push(`${SOURCE}: readOn is not a YYYY-MM-DD date`);
  if (tsReadOn && sourceJson.readOn && tsReadOn !== sourceJson.readOn) {
    problems.push(`${CANONICAL}: readOn ${tsReadOn} disagrees with ${SOURCE} readOn ${sourceJson.readOn}`);
  }
  if (!(typeof sourceJson.usdPerPayment === "number" && sourceJson.usdPerPayment > 0)) {
    problems.push(`${SOURCE}: usdPerPayment is not a positive number`);
  }
  if (!/^https:\/\//.test(String(sourceJson.sourceUrl ?? ""))) {
    problems.push(`${SOURCE}: sourceUrl is not an HTTPS URL`);
  }
  if (!String(sourceJson.quote ?? "").trim()) problems.push(`${SOURCE}: quote is empty`);
  const note = functionBody(tsText, "settlementCostNote");
  if (!note) {
    problems.push(`${CANONICAL}: settlementCostNote is missing`);
  } else {
    if (!note.includes("SETTLEMENT_COST.readOn")) {
      problems.push(`${CANONICAL}: settlementCostNote does not print SETTLEMENT_COST.readOn beside the figure`);
    }
    if (!note.includes("SETTLEMENT_COST.usdPerPayment")) {
      problems.push(`${CANONICAL}: settlementCostNote does not read SETTLEMENT_COST.usdPerPayment`);
    }
  }
  const sourceLine = functionBody(tsText, "settlementCostSourceLine");
  if (!sourceLine) problems.push(`${CANONICAL}: settlementCostSourceLine is missing`);
  else if (!sourceLine.includes("SETTLEMENT_COST.readOn")) {
    problems.push(`${CANONICAL}: settlementCostSourceLine does not print SETTLEMENT_COST.readOn`);
  }
  return problems;
}

function readSource() {
  const path = join(ROOT, SOURCE);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if (SOURCE_EXTENSIONS.has(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist", ".open-next"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

function main() {
  const sourcePath = join(ROOT, SOURCE);
  const canonicalPath = join(ROOT, CANONICAL);
  if (!existsSync(sourcePath) || !existsSync(canonicalPath)) {
    console.error(`settlement-cost: ${sourcePath} or ${canonicalPath} is missing`);
    return 2;
  }
  let source;
  let generated = null;
  try {
    source = JSON.parse(readFileSync(sourcePath, "utf8"));
  } catch (error) {
    console.error(`settlement-cost: ${SOURCE} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const generatedPath = join(ROOT, GENERATED);
  if (existsSync(generatedPath)) {
    try {
      generated = JSON.parse(readFileSync(generatedPath, "utf8"));
    } catch (error) {
      console.error(`settlement-cost: ${GENERATED} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }

  const labels = figureLabels(source, generated);
  const problems = checkCanonical(readFileSync(canonicalPath, "utf8"), source);

  const files = SCAN_ROOTS.flatMap((root) => walk(join(ROOT, root)));
  for (const file of files) {
    const rel = relative(ROOT, file).split("\\").join("/");
    const text = readFileSync(file, "utf8");
    problems.push(...scanText(text, rel, labels));
  }

  for (const surface of QUOTING_SURFACES) {
    const path = join(ROOT, surface);
    if (!existsSync(path)) {
      problems.push(`${surface}: a known quoting surface is missing`);
      continue;
    }
    if (!WIRED.test(readFileSync(path, "utf8"))) {
      problems.push(`${surface}: no longer imports or renders the dated settlement cost`);
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    console.error(`\nsettlement-cost: ${problems.length} problem(s); a per-settlement fee must be dated on the page.`);
    return 1;
  }
  console.log(
    `settlement-cost: ${files.length} source file(s) scanned, ${QUOTING_SURFACES.length} quoting surface(s) wired; ` +
      `the fee is dated ${source.readOn}.`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

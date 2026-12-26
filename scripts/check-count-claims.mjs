#!/usr/bin/env node
/**
 * A count in prose is a claim, and prose does not compile.
 *
 * "ten packages and ten tools" was true when it was written and became false the moment two framework packages were added — nothing
 * checks markdown numbers, so it silently understated the project. The tool count is guarded by a test; this guards the prose.
 *
 * #2063: the manifest, the OpenAPI document and the MCP / AI SDK READMEs were unchecked, "ten-tool /mcp" was not matched (the
 * regex only allowed whitespace) and "Twenty-one packages" was skipped because the word map stopped at sixteen. Each of those four
 * files must now state a tool count equal to TOOL_NAMES.length; a wrong or missing count fails.
 *
 *   node scripts/check-count-claims.mjs
 *
 * Exit 0 every count matches · 10 one does not.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Resolved from the script, never hardcoded: CI checks out to a different path, and a hardcoded root passed locally and failed there.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Number words from one to ninety-nine, so "Twenty-one packages" is a claim and not a skipped suffix. */
export const WORDS = (() => {
  const words = {};
  ONES.forEach((word, index) => {
    words[word] = index + 1;
  });
  Object.assign(words, TEENS);
  for (const [tens, value] of Object.entries(TENS)) {
    words[tens] = value;
    ONES.forEach((word, index) => {
      words[`${tens}-${word}`] = value + index + 1;
    });
  }
  return words;
})();

const NUMBER_ALTERNATIVES = Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|");

/**
 * Hyphen-aware: "ten-tool /mcp" (singular) and "ten tools" (plural) are both claims. The lookbehind keeps
 * "one packages" from matching inside "Twenty-one packages" now that "one" is in the word map.
 */
export const CLAIM = new RegExp(
  `(?<![\\w-])(\\d{1,3}|${NUMBER_ALTERNATIVES})(?:\\s+|-)(MCP\\s+)?(tools?|packages)\\b`,
  "gi",
);

export function parseCount(raw) {
  const lower = raw.toLowerCase();
  return /^\d+$/.test(lower) ? Number(lower) : WORDS[lower];
}

export function findCountClaims(text) {
  const claims = [];
  for (const match of text.matchAll(CLAIM)) {
    const value = parseCount(match[1]);
    if (value === undefined) continue;
    claims.push({
      index: match.index,
      match: match[0],
      raw: match[1],
      value,
      kind: match[3].toLowerCase().startsWith("tool") ? "tools" : "packages",
    });
  }
  return claims;
}

/**
 * The four surfaces #2063 added. Each must state the MCP tool count, so removing the sentence cannot make the
 * guard silently pass by scanning zero claims.
 */
export const REQUIRED_TOOL_FILES = [
  "apps/console/src/lib/agent-manifest.ts",
  "apps/hosted/src/routes/openapi.ts",
  "packages/mcp/README.md",
  "packages/ai-sdk/README.md",
];

/** Package descriptions are prose too, and npm shows them before anything else. */
function packageDescriptions(root) {
  return readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `packages/${d.name}/package.json`)
    .filter((f) => existsSync(join(root, f)));
}

export function countClaimFiles(root) {
  return [
    "README.md",
    "apps/console/src/app/page.tsx",
    "apps/console/src/app/llms.txt/route.ts",
    "apps/console/src/app/llms-full.txt/route.ts",
    // #959: the static server card said "Nine MCP tools" against a ten-tool server. The card is a
    // surface an MCP crawler reads first, so its count is a claim like any other.
    /* #932: the two MCP server cards describe the tool count too. The Worker interpolates
       `${TOOL_NAMES.length}`; the apex copy is generated with the numeral. Scanning both means a
       regression to a typed word fails here instead of shipping to a registry scanner. */
    "apps/hosted/src/routes/well-known-mcp.ts",
    "apps/console/public/.well-known/mcp.json",
    // #2063: the four surfaces that also state the tool count and were never scanned.
    ...REQUIRED_TOOL_FILES,
    ...packageDescriptions(root),
  ];
}

export function loadCountClaimFiles(root) {
  const files = new Map();
  for (const rel of countClaimFiles(root)) files.set(rel, readFileSync(join(root, rel), "utf8"));
  return files;
}

export function readCounts(root) {
  const manifest = readFileSync(`${root}/apps/console/src/lib/agent-manifest.ts`, "utf8");
  const packages = new Set([...manifest.matchAll(/"(@paystage\/[a-z0-9-]+)":/g)].map((m) => m[1])).size;

  // The tool list is the single source of truth the MCP package exports.
  const toolsSource = readFileSync(`${root}/packages/mcp/src/tools.ts`, "utf8");
  const toolList = /export const TOOL_NAMES = \[([\s\S]*?)\];/.exec(toolsSource)?.[1] ?? "";
  const tools = new Set([...toolList.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1])).size;
  return { tools, packages };
}

/** Pure over an in-memory file map so the fixture test can break one claim without editing the tree. */
export function evaluateCountClaims(files, tools, packages) {
  const problems = [];
  let checked = 0;
  const toolClaimsByFile = new Map();

  for (const [file, text] of files) {
    for (const claim of findCountClaims(text)) {
      const actual = claim.kind === "tools" ? tools : packages;
      checked += 1;
      if (claim.kind === "tools") toolClaimsByFile.set(file, (toolClaimsByFile.get(file) ?? 0) + 1);
      if (claim.value !== actual) problems.push(`${file}: says ${claim.match}, there are ${actual}`);
    }
  }

  for (const file of REQUIRED_TOOL_FILES) {
    if (!toolClaimsByFile.get(file)) {
      problems.push(`${file}: states no tool count (expected ${tools} from TOOL_NAMES.length)`);
    }
  }

  return { problems, checked };
}

export function main() {
  const { tools, packages } = readCounts(ROOT);
  const { problems, checked } = evaluateCountClaims(loadCountClaimFiles(ROOT), tools, packages);
  for (const p of problems) console.error(`  FAIL ${p}`);
  console.log(
    problems.length === 0
      ? `count-claims: ${checked} count(s) checked against ${tools} tools and ${packages} packages`
      : `count-claims: ${problems.length} of ${checked} checked count(s) wrong (${tools} tools, ${packages} packages)`,
  );
  process.exit(problems.length === 0 ? 0 : 10);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

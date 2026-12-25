#!/usr/bin/env node
/**
 * #1924: an AX1 page that lists a paying wallet beside a K level must say whose K level it is.
 *
 * R864 (2026-12-23) found AX1's per-wallet console routes (`/wallet/<addr>`, `/agents/<addr>`, `/keys/<addr>`)
 * all 307-redirect and no public API exists; the public token page exposes only the Key ladder with no
 * wallet/owner/agent field. R658 (2026-12-19 UTC) observed K0 paying wallets in every discounted price group
 * because the paying wallet is the agent's and the owner's K level sets the price. So a page that prints a
 * paying wallet (or payer) beside a K level without saying whether the K level is the wallet's or the owner's
 * states a fact it cannot know — the paying wallet's own balance is not the billed tier.
 *
 *   node scripts/check-ax1-key-attribution.mjs
 *
 * Exit 0 clean · 1 a page or the mapping doc is missing the attribution · 2 a source surface is unreadable.
 *
 * The mapping doc `docs/specs/ax1-owner-agent-mapping.md` records the public-surface limits, the owner-holds-Key /
 * agent-wallet-pays mapping and the K0-in-discounted-group explanation. The check is source-only and offline.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOC = "docs/specs/ax1-owner-agent-mapping.md";
const SURFACES = [
  "apps/console/src/app",
  "apps/console/src/components",
];

/** A K level or the Key ladder is mentioned. */
export const K_LEVEL = /(?:\bK[0-3]\b|Key level|\bK level\b|weeklyScoredRunCap|weekly scored-run cap)/;
/** A paying wallet / payer is mentioned. */
export const WALLET = /\b(?:wallet|wallets|payer|payers|paying)\b/i;

/** The three claims a page listing a paying wallet with a K level must make. */
export const ATTRIBUTION = {
  owner: /(?:owner(?:'s|’s)\s+(?:\$AX1\s+)?(?:K level|Key level|Key))|(?:K level[^.\n]{0,100}\bowner(?:'s|’s)?\b)|(?:owner(?:'s|’s)?[^.\n]{0,100}\bK level)/i,
  agentWallet: /(?:agent(?:'s|’s)?\s+wallet)|(?:wallet\s+is\s+the\s+agent(?:'s|’s)?)/i,
  notWallet: /not\s+(?:the\s+)?(?:paying\s+)?wallet(?:'s|’s)?/i,
};

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(?<!:)\/\/[^\n]*/g, "");
}

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if (extname(path) === ".tsx") out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

/**
 * Scan rendered page/component copy. A file that mentions K levels and wallets/payers is a page that lists a
 * paying wallet beside a K level; it must carry all three attribution claims. Comments are not copy.
 */
export function scanPageText(source, file = "<text>") {
  const copy = stripComments(source);
  if (!(K_LEVEL.test(copy) && WALLET.test(copy))) return [];
  const problems = [];
  if (!ATTRIBUTION.owner.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say the K level is the owner's" });
  }
  if (!ATTRIBUTION.agentWallet.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say the paying wallet is the agent's" });
  }
  if (!ATTRIBUTION.notWallet.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say the K level is not the paying wallet's" });
  }
  return problems;
}

/** The mapping doc must state the public-surface limits, the mapping and the K0 case with dated sources. */
export function checkMappingDoc(text) {
  const problems = [];
  const require = (label, pattern) => {
    if (!pattern.test(text)) problems.push(`${DOC}: ${label}`);
  };
  require("states the login-gated per-wallet routes (307)", /\/wallet\/<addr>[\s\S]*307|\/wallet\/[\s\S]*307/);
  require("names /wallet/<addr>, /agents/<addr> and /keys/<addr>", /\/wallet\/<addr>[\s\S]*\/agents\/<addr>[\s\S]*\/keys\/<addr>/);
  require("states there is no public API (404)", /no public API/i);
  require("names the public token page with no wallet/owner/agent field", /no wallet, owner or agent field/i);
  require("states the owner holds the Key and the agent wallet pays", /owner\s+holds\s+the\s+Key;\s+the\s+agent\s+wallet\s+pays/i);
  require("states the K level is the owner's, not the paying wallet's", /K level that sets the price is the owner's, not the paying wallet's/i);
  require("explains the K0-in-discounted-group case", /K0-in-discounted-group/i);
  require("says the paying wallet is the agent's and the owner's K level sets the price", /paying wallet\s+is the agent's wallet,\s+while the owner's K level sets the price/i);
  require("dates the sources R658 and R864", /R658[\s\S]*R864|R864[\s\S]*R658/);
  return problems;
}

export function loadSurfaceFiles(root = ROOT) {
  return [...new Set(SURFACES.flatMap((surface) => walk(join(root, surface))))];
}

export function evaluate(root = ROOT) {
  const problems = [];
  const docPath = join(root, DOC);
  if (!existsSync(docPath)) {
    problems.push({ file: DOC, problem: "mapping doc is missing" });
  } else {
    for (const problem of checkMappingDoc(readFileSync(docPath, "utf8"))) {
      problems.push({ file: problem.split(": ")[0], problem: problem.slice(DOC.length + 2) });
    }
  }
  const files = loadSurfaceFiles(root);
  if (files.length === 0) {
    return { files, problems: [{ file: SURFACES.join(", "), problem: "no page/component sources found — the guard is looking in the wrong place" }], unreadable: true };
  }
  for (const full of files) {
    const relative = full.replace(`${root}/`, "");
    for (const problem of scanPageText(readFileSync(full, "utf8"), relative)) problems.push(problem);
  }
  return { files, problems, unreadable: false };
}

export function main() {
  let result;
  try {
    result = evaluate(ROOT);
  } catch (error) {
    console.error(`ax1-key-attribution: cannot read source surfaces — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (result.unreadable) {
    for (const v of result.problems) console.error(`ax1-key-attribution: ${v.file} — ${v.problem}`);
    process.exit(2);
  }
  if (result.problems.length > 0) {
    console.error(`ax1-key-attribution: ${result.problems.length} attribution problem(s)`);
    for (const v of result.problems.slice(0, 20)) console.error(`  ${v.file} — ${v.problem}`);
    console.error("  a paying wallet is the agent's; the K level that sets the price is the owner's. Say so on the page, and keep docs/specs/ax1-owner-agent-mapping.md dated.");
    process.exit(1);
  }
  console.log(`ax1-key-attribution: ${result.files.length} page/component source(s), every K-level copy says the K level is the owner's; mapping doc present with K0 case`);
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

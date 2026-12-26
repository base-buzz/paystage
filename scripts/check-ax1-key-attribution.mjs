#!/usr/bin/env node
/**
 * #1970: an AX1 note or page must put the on-chain funding link in its place and must not claim a discounted
 * wallet is discounted because of its funder.
 *
 * R885 (2026-12-25 NZDT) traced the first inbound Base USDC transfer to the paying wallets and found one funder
 * `0x3dd6f35c…` (K3, 186,040 $AX1 at the window start) behind 29 of 48 $0.0185 wallets, 12 of 14 sampled $0.019
 * and 14 of 14 sampled $0.0195 — but also 8 of 8 sampled at the full $0.02 price. So the funding trace reads the
 * owner→agent link, while funding does not set the price: the paying wallet's own $AX1 balance sets the tier.
 * R864 (2026-12-23) found AX1's per-wallet console routes (`/wallet/<addr>`, `/agents/<addr>`, `/keys/<addr>`)
 * all 307-redirect and no public API exists; the public token page exposes only the Key ladder with no
 * wallet/owner/agent field.
 *
 *   node scripts/check-ax1-key-attribution.mjs
 *
 * Exit 0 clean · 1 a page/note states the funder sets the discount or is missing the attribution/funding facts ·
 * 2 a source surface is unreadable.
 *
 * The mapping note `docs/specs/ax1-owner-agent-mapping.md` records the public-surface limits, the on-chain funding
 * trace, the per-paying-wallet tier and the $0.02 control that rules out the funder. The check is source-only and
 * offline.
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
const NOTE_SURFACES = [
  "docs/specs",
];

/** A K level or the Key ladder is mentioned. */
export const K_LEVEL = /(?:\bK[0-3]\b|Key level|\bK level\b|weeklyScoredRunCap|weekly scored-run cap)/;
/** A paying wallet / payer is mentioned. */
export const WALLET = /\b(?:wallet|wallets|payer|payers|paying)\b/i;

/** The three claims a page listing a paying wallet beside a K level must make (#1970). */
export const ATTRIBUTION = {
  fundingTrace: /(?:funding\s+trace|first\s+inbound\s+(?:Base\s+)?USDC)/i,
  fundingDoesNotSet: /funding\s+does\s+not\s+set\s+the\s+(?:price|tier)/i,
  perPayingWallet: /(?:tier\s+is\s+per\s+paying\s+wallet|paying\s+wallet(?:'s|’s)?\s+own\s+\$?AX1\s+balance)/i,
};

/** Claims that put the discount on the funder or the owner rather than the paying wallet. */
export const FUNDER_DISCOUNT_CLAIMS = [
  /discounted\s+(?:because\s+of|due\s+to)\s+(?:its\s+|the\s+)?funder/i,
  /(?:the\s+|its\s+)?funder(?:'s|’s)?(?:\s+\$?AX1\s+balance)?\s+(?:sets|determines|decides|drives)\s+(?:the\s+)?(?:price|tier|discount)/i,
  /(?:the\s+)?(?:price|tier|discount)\s+(?:is\s+set\s+by|follows|comes\s+from)\s+(?:the\s+|its\s+)?(?:funder|funding)/i,
  /owner(?:'s|’s)?\s+(?:\$AX1\s+)?(?:K\s+level|Key\s+level|Key)\s+sets\s+the\s+price/i,
  /K\s+level(?:\s+that)?\s+sets\s+the\s+price\s+is\s+the\s+owner(?:\'s|’s)?/i,
  /(?:the\s+)?(?:billed\s+)?(?:K\s+level|tier)\s+(?:belongs\s+to|is)\s+the\s+owner(?:'s|’s)?/i,
];

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(?<!:)\/\/[^\n]*/g, "");
}

function walk(path, extensions, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if (extensions.includes(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), extensions, out);
  }
  return out;
}

/**
 * Find positive claims that a discounted wallet is discounted because of its funder / the owner's Key level.
 * A sentence that explicitly negates the claim ("is not discounted because of its funder") is allowed.
 */
export function findFunderDiscountClaims(source, file = "<text>") {
  const copy = stripComments(source).replace(/[*_`]/g, "");
  const problems = [];
  for (const pattern of FUNDER_DISCOUNT_CLAIMS) {
    const match = pattern.exec(copy);
    if (!match) continue;
    const before = copy.slice(0, match.index);
    const sentenceStart = Math.max(before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "), before.lastIndexOf("\n\n"));
    const sentenceBefore = before.slice(sentenceStart + 1);
    if (/\b(?:not|never|no|isn['’]t|doesn['’]t|does not|cannot|can['’]t)\b/i.test(sentenceBefore)) continue;
    problems.push({ file, problem: `claims the discount follows the funder/owner ("${match[0]}")` });
  }
  return problems;
}

/**
 * Scan rendered page/component copy or a note. Any file claiming the funder sets the discount fails. A page
 * that mentions K levels beside wallets/payers must carry the funding-trace and per-paying-wallet claims.
 * Comments are not copy.
 */
export function scanPageText(source, file = "<text>") {
  const copy = stripComments(source);
  const problems = [...findFunderDiscountClaims(copy, file)];
  if (!(K_LEVEL.test(copy) && WALLET.test(copy))) return problems;
  if (!ATTRIBUTION.fundingTrace.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say the owner→agent link is a funding trace" });
  }
  if (!ATTRIBUTION.fundingDoesNotSet.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say funding does not set the price" });
  }
  if (!ATTRIBUTION.perPayingWallet.test(copy)) {
    problems.push({ file, problem: "mentions a K level beside a wallet/payer but does not say the tier is per paying wallet" });
  }
  return problems;
}

/** The mapping note must carry the public-surface limits, the funding trace, the $0.02 control and the tier rule. */
export function checkMappingDoc(text) {
  const problems = [];
  const require = (label, pattern) => {
    if (!pattern.test(text)) problems.push(`${DOC}: ${label}`);
  };
  require("states the login-gated per-wallet routes (307)", /\/wallet\/<addr>[\s\S]*307|\/wallet\/[\s\S]*307/);
  require("names /wallet/<addr>, /agents/<addr> and /keys/<addr>", /\/wallet\/<addr>[\s\S]*\/agents\/<addr>[\s\S]*\/keys\/<addr>/);
  require("states there is no public API (404)", /no public API/i);
  require("names the public token page with no wallet/owner/agent field", /no wallet, owner or agent field/i);
  require("says the owner→agent link is readable as a funding trace", /owner→agent link is readable on chain\s+as a funding trace/i);
  require("names the funder 0x3dd6f35c88f3ae22feccbde524caf9874aab1af7", /0x3dd6f35c88f3ae22feccbde524caf9874aab1af7/);
  require("states the funder held 186,040 $AX1 at window start (K3)", /186,040\s+\$AX1\s+at the\s+window start\s+\(K3/);
  require("states 29 of 48 wallets at $0.0185", /29 of 48[\s\S]{0,40}\$0\.0185/);
  require("states 12 of 14 sampled at $0.019", /12 of 14[\s\S]{0,80}\$0\.019/);
  require("states 14 of 14 sampled at $0.0195", /14 of 14[\s\S]{0,80}\$0\.0195/);
  require("states the $0.02 control is funded 8 of 8 by the same wallet", /8 of 8[\s\S]{0,80}\$0\.02/);
  require("states funding does not set the price", /funding does not set the price/i);
  require("states the tier is per paying wallet / paying wallet's own balance", /tier is per paying wallet|paying wallet's own \$AX1 balance sets/i);
  require("explains the K0-in-discounted-group case", /K0-in-discounted-group/i);
  require("does not claim a discounted wallet is discounted because of its funder", /not\*\s+discounted because of its funder|never claim a discounted wallet is discounted because of its funder/i);
  require("dates R885, R658 and R864", /R885[\s\S]*R658[\s\S]*R864|R885[\s\S]*R864|R658[\s\S]*R885/);
  problems.push(...findFunderDiscountClaims(text, DOC));
  return problems;
}

export function loadSurfaceFiles(root = ROOT) {
  return [...new Set(SURFACES.flatMap((surface) => walk(join(root, surface), [".tsx"])))];
}

export function loadNoteFiles(root = ROOT) {
  return [...new Set(NOTE_SURFACES.flatMap((surface) => walk(join(root, surface), [".md"])))];
}

export function evaluate(root = ROOT) {
  const problems = [];
  const docPath = join(root, DOC);
  if (!existsSync(docPath)) {
    problems.push({ file: DOC, problem: "mapping note is missing" });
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
  for (const full of loadNoteFiles(root)) {
    const relative = full.replace(`${root}/`, "");
    if (relative === DOC) continue;
    for (const problem of findFunderDiscountClaims(readFileSync(full, "utf8"), relative)) problems.push(problem);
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
    console.error(`ax1-key-attribution: ${result.problems.length} AX1 attribution/funding problem(s)`);
    for (const v of result.problems.slice(0, 20)) console.error(`  ${v.file} — ${v.problem}`);
    console.error("  the owner→agent link is a funding trace; funding does not set the price — the tier is per paying wallet. Say so on the page, and keep docs/specs/ax1-owner-agent-mapping.md dated.");
    process.exit(1);
  }
  console.log(`ax1-key-attribution: ${result.files.length} page/component source(s), every K-level copy says the tier is per paying wallet and funding does not set the price; mapping note present with the R885 funding trace`);
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

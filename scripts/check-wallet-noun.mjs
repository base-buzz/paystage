#!/usr/bin/env node
/**
 * A wallet count is not a buyer count, and the copy may not pretend otherwise (row #730).
 *
 * R81 traced ax1's top ten payers on-chain on 2026-12-03: every one sent only to ax1, and none of the top four had
 * received any USDC in the previous 24 hours — pre-funded single-purpose wallets. An agent fleet and an operator's
 * shards both look exactly like that from a `Transfer` log, so **the chain counts wallets, never buyers or agents**.
 *
 *   node scripts/check-wallet-noun.mjs        # exit 0 the market copy says wallets · 1 a wallet count is called buyers/agents · 2 the allowlist is malformed
 *
 * The rule, stated narrowly on purpose:
 *
 *  - a count adjacent to `buyer`, `agent`, `user` or `customer` in published market copy is a violation;
 *  - a table column or label such as `Buyers 24h` is a violation, because the column counts payer addresses;
 *  - `16 wallets` passes; `16 buyers` fails; `{row.buyers} buyers` fails.
 *
 * **The allowlist is exact text with a reason, never a regex.** `scripts/lib/wallet-noun-allowlist.json` names the file,
 * the literal phrase and the reason it is genuinely a person or a client. An entry without a reason, without evidence,
 * or whose phrase is no longer in the file is a hard error — a stale exception must be fixed or deleted, not silently
 * carried. The guard never infers "this looks like a person" from a pattern.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST = join(ROOT, "scripts/lib/wallet-noun-allowlist.json");

/**
 * The market copy this monitors. The list is deliberately the surfaces that publish per-seller or per-payer counts:
 * a product page about preflight says "buyer" in its ordinary sense and is not a market measurement.
 */
const SURFACES = [
  "apps/console/src/app/board",
  "apps/console/src/app/board-site",
  "apps/console/src/app/market",
  "apps/console/src/app/lab",
  "apps/console/src/components/board-site",
  "apps/console/src/components/SettlementsFeedSection.tsx",
  "apps/console/src/components/SettlementsFeedLive.tsx",
  "apps/console/src/components/MarketDemandPanel.tsx",
  "apps/console/src/components/MarketObservatoryPanel.tsx",
  "apps/console/src/lib/board-model.ts",
  "apps/console/src/lib/settlements-feed.ts",
  "apps/console/src/lib/market-demand.ts",
  "apps/console/src/lib/market-series.ts",
  "apps/console/src/lib/market-organic.ts",
  "apps/console/src/lib/checked-sellers.ts",
  "apps/console/src/lib/agent-manifest.ts",
  "docs/state/alpha-manifest.json",
];

const NOUN = String.raw`(?:buyers?|agents?|users?|customers?)`;

/**
 * Count-shaped copy patterns. Each one exists for a real rendering shape in the console, not as a prose heuristic:
 * a literal number, a JSX expression, a template interpolation, a column label, or a table header.
 */
export const PATTERNS = [
  new RegExp(String.raw`(?<![\w.])[\d][\d,]*\s+${NOUN}\b`, "gi"),
  new RegExp(String.raw`[})]\s*${NOUN}\b`, "gi"),
  new RegExp(String.raw`\$\{[^}\n]+\}\s*${NOUN}\b`, "gi"),
  new RegExp(String.raw`\b${NOUN}\s+(?:24h|7d|30d|in this table|count|column|per)\b`, "gi"),
  new RegExp(String.raw`>\s*${NOUN}\s*(?:24h|7d|30d)?\s*<`, "gi"),
];

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if ([".ts", ".tsx", ".md", ".json"].includes(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

/** Lines that are comments are not copy; a schema comment may name the field without rendering a noun. */
function isComment(line) {
  const trimmed = line.trim();
  return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*") || trimmed.startsWith("{/*");
}

/**
 * Scan one string and return every count-shaped use of a forbidden noun. Exported so the test can prove the guard
 * trips on `12 buyers` and stays silent on `12 wallets` without touching a real page.
 */
export function scanText(text, file = "<text>") {
  const violations = [];
  text.split("\n").forEach((line, index) => {
    if (isComment(line)) return;
    // A data field (`buyers: 0`, `{ buyers: 0 }`) is a shape, not a rendered noun.
    if (/\b(buyers?|agents?|users?|customers?)\s*:/.test(line)) return;
    const matches = [];
    for (const pattern of PATTERNS) {
      for (const match of line.matchAll(pattern)) {
        matches.push({ start: match.index, end: match.index + match[0].length, phrase: match[0].trim() });
      }
    }
    // One rendered count can match two shapes (`${n} agents` is both a template and a `}` count). Report the widest
    // match once, so a page with one bad sentence is one violation, not two.
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let lastEnd = -1;
    for (const match of matches) {
      if (match.start < lastEnd) continue;
      lastEnd = match.end;
      violations.push({ file, line: index + 1, phrase: match.phrase });
    }
  });
  return violations;
}

/** The allowlist must be reasons, not labels: every field is required and every phrase must still exist. */
export function validateAllowlist(entries, read = (file) => readFileSync(join(ROOT, file), "utf8")) {
  const problems = [];
  if (!Array.isArray(entries)) return ["allowlist `allow` must be an array"];
  entries.forEach((entry, index) => {
    const at = `allow[${index}]`;
    for (const field of ["file", "phrase", "reason", "evidence"]) {
      if (typeof entry?.[field] !== "string" || entry[field].trim() === "") {
        problems.push(`${at}: missing ${field}`);
      }
    }
    if (problems.some((problem) => problem.startsWith(`${at}:`))) return;
    if (entry.reason.trim().length < 24) {
      problems.push(`${at}: reason is too short to be a reason — say why the noun is a person or a client`);
    }
    if (!existsSync(join(ROOT, entry.file))) {
      problems.push(`${at}: ${entry.file} does not exist`);
      return;
    }
    if (!read(entry.file).includes(entry.phrase)) {
      problems.push(`${at}: the phrase "${entry.phrase}" is no longer in ${entry.file} — delete or update the exception`);
    }
  });
  return problems;
}

function loadAllowlist() {
  if (!existsSync(ALLOWLIST)) return { entries: [], problems: [] };
  let payload;
  try {
    payload = JSON.parse(readFileSync(ALLOWLIST, "utf8"));
  } catch (error) {
    return { entries: [], problems: [`cannot parse ${ALLOWLIST}: ${String(error).slice(0, 160)}`] };
  }
  const entries = payload?.allow;
  return { entries: Array.isArray(entries) ? entries : [], problems: validateAllowlist(entries) };
}

export function main() {
  const { entries, problems: allowlistProblems } = loadAllowlist();
  if (allowlistProblems.length > 0) {
    console.error(`wallet-noun: ${allowlistProblems.length} allowlist problem(s) — an exception needs a reason, evidence and a live phrase`);
    for (const problem of allowlistProblems.slice(0, 20)) console.error(`  ${problem}`);
    process.exit(2);
  }

  const allowed = new Set(entries.map((entry) => `${entry.file}\u0000${entry.phrase}`));
  const files = [...new Set(SURFACES.flatMap((surface) => walk(join(ROOT, surface))))];
  if (files.length === 0) {
    console.error("wallet-noun: no market copy surfaces found — the guard is looking in the wrong place");
    process.exit(2);
  }

  const violations = [];
  for (const file of files) {
    const relative = file.replace(`${ROOT}/`, "");
    for (const violation of scanText(readFileSync(file, "utf8"), relative)) {
      if (allowed.has(`${relative}\u0000${violation.phrase}`)) continue;
      violations.push(violation);
    }
  }

  if (violations.length > 0) {
    console.error(`wallet-noun: ${violations.length} wallet count(s) described as buyers, agents, users or customers`);
    for (const violation of violations.slice(0, 20)) {
      console.error(`  ${violation.file}:${violation.line}  "${violation.phrase}" — say wallet, and cite R81 where concentration is published`);
    }
    console.error("  a count of payer addresses is a count of wallets; an allowlist entry needs an exact phrase and a reason in scripts/lib/wallet-noun-allowlist.json");
    process.exit(1);
  }

  console.log(
    `wallet-noun: ${files.length} market copy file(s), every payer count says wallet; ${entries.length} reviewed exception(s) with a reason`,
  );
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

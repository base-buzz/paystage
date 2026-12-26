#!/usr/bin/env node
/**
 * #1589: Coinbase Wallet is a placement, not a seller, and its x402 buyer channels are three with their gates.
 *
 * Base App was renamed Coinbase Wallet and Base's docs mark MiniKit and mini apps "Sunset" (R562, 2026-12-18). The
 * AX1 Console partner apps sport.fun and Upshot are **Coinbase Wallet app links (Base App; mini apps sunset)**,
 * not "Base App mini apps" and not x402 sellers. A buyer in the wallet reaches x402 through exactly three
 * channels, each with its own gate: **Wallet MCP** (a Bazaar listing), **Coinbase MCP** (the curated catalog of 7)
 * and a web app's **useX402** (any 402 URL). There is no mini-app x402 rail, and in-wallet settlements are ordinary
 * Base USDC transfers already in the on-chain counts.
 *
 *   node scripts/check-coinbase-wallet-channels.mjs              # the record + the 402board surfaces
 *   node scripts/check-coinbase-wallet-channels.mjs --surface F  # also audit a rendered surface's text
 *
 * Exit 0 clean · 1 a broken record or a forbidden claim · 2 the record or a surface is unreadable.
 *
 * No network: every figure is read from the committed record
 * `apps/console/src/lib/coinbase-wallet-channels.generated.json`, copied from the ops evidence
 * `docs/research/r562-base-app-x402-2026-12-18.json`.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = resolve(ROOT, "apps/console/src/lib/coinbase-wallet-channels.generated.json");

/** The one label the partner placement may carry. */
export const PARTNER_LABEL = "Coinbase Wallet app links (Base App; mini apps sunset)";

/** The three channels and the gate each one has. A missing or renamed gate is a broken record. */
export const EXPECTED_CHANNELS = {
  walletMcp: { name: "Wallet MCP", gateShort: "Bazaar listing" },
  coinbaseMcp: { name: "Coinbase MCP", gateShort: "curated catalog" },
  webAppUseX402: { name: "Web app useX402", gateShort: "none" },
};

/** Coinbase MCP's catalog as R562 read it: seven providers, by name. */
export const EXPECTED_CATALOG = ["Arkham", "Dripstack", "Exa", "Glassnode", "Massive", "Nansen", "You.com"];

/** The surfaces a stranger reads: the method page, the panel and the module that types the sentences. */
export const SURFACES = [
  "apps/console/src/app/board-site/method/page.tsx",
  "apps/console/src/components/board-site/CoinbaseWalletChannelsPanel.tsx",
  "apps/console/src/lib/coinbase-wallet-channels.ts",
];

/** A sentence that negates a claim is not the claim: "not a mini-app x402 rail" passes. */
const NEGATED = /\b(?:no|not|never|none|without|isn't|is not|does not|doesn't|has no)\b[^.\n]{0,40}$/i;

/**
 * The claims this row exists to refuse. Each pattern is a claim, and each is skipped when the text just before it
 * negates it, so the honest sentence ("there is no mini-app x402 rail") is allowed while the claim is not.
 */
export const FORBIDDEN = [
  {
    rule: "base-app-mini-app-seller",
    // "Base App mini app" used as a seller or a rail label.
    pattern: /Base App mini[- ]?apps?[^.\n]{0,80}\b(?:x402|seller|host|payee|rail|payment|pays?|buyer)\b/gi,
  },
  {
    rule: "mini-app-x402-rail",
    // A mini app claimed to be an x402 rail, channel or payment surface.
    pattern: /mini[- ]?apps?[^.\n]{0,60}\b(?:x402\s+(?:rail|channel|payment|pays?|buyer)|pays?\s+x402)\b/gi,
  },
  {
    rule: "coinbase-wallet-has-no-x402",
    pattern: /Coinbase Wallet[^.\n]{0,40}\b(?:has|offers|supports|provides)\s+no\s+x402\b/gi,
  },
  {
    rule: "in-wallet-demand-missing",
    // "in-wallet demand/settlements ... missing/absent/not in ... on-chain counts". "is not missing" is the
    // honest sentence, so this rule alone reads the negation inside the match.
    pattern: /in[- ]wallet[^.\n]{0,60}\b(?:missing|absent|not)\b[^.\n]{0,40}on-?chain/gi,
    negatableInside: true,
  },
  {
    rule: "hidden-in-wallet-demand",
    pattern: /hidden\s+(?:in[- ]wallet\s+)?(?:x402\s+)?demand/gi,
  },
];

/**
 * Scan one string for the forbidden claims. Exported so the test proves the guard bites on "Base App mini app" as
 * an x402 seller and stays silent on the honest sentence, without touching a real page.
 */
export function scanText(text, file = "<text>") {
  const violations = [];
  text.split("\n").forEach((line, index) => {
    if (/^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(line)) return;
    for (const { rule, pattern, negatableInside } of FORBIDDEN) {
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        const before = line.slice(Math.max(0, match.index - 60), match.index);
        // "there is no mini-app rail" negates just before the match; "is not missing" only for its own rule.
        if (NEGATED.test(before) || (negatableInside && /\b(?:not|never|no)\b/i.test(match[0]))) continue;
        violations.push({ file, line: index + 1, rule, phrase: match[0].trim() });
      }
    }
  });
  return violations;
}

/** The record must say what the row says: the label, three gated channels, and on-chain settlement. */
export function checkRecord(record) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (record?.partnerLabel !== PARTNER_LABEL) fail(`partnerLabel is ${JSON.stringify(record?.partnerLabel)}, expected ${JSON.stringify(PARTNER_LABEL)}`);
  if (record?.naming?.baseAppRenamedTo !== "Coinbase Wallet") fail("naming does not say Base App was renamed Coinbase Wallet");
  if (record?.naming?.miniKitAndMiniAppsStatus !== "Sunset") fail("naming does not say MiniKit and mini apps are Sunset");
  if (!/Sunset[\s\S]*standard web apps/.test(String(record?.naming?.quote ?? ""))) fail("the quoted Base docs sentence is missing the sunset or the standard-web-app part");

  const channels = Array.isArray(record?.channels) ? record.channels : [];
  if (channels.length !== 3) fail(`the record lists ${channels.length} channels, the wallet has 3`);
  for (const [key, want] of Object.entries(EXPECTED_CHANNELS)) {
    const channel = channels.find((entry) => entry.key === key);
    if (!channel) {
      fail(`the record has no ${key}`);
      continue;
    }
    if (channel.name !== want.name) fail(`${key} is named ${JSON.stringify(channel.name)}, expected ${JSON.stringify(want.name)}`);
    if (channel.gateShort !== want.gateShort) fail(`${key} gate is ${JSON.stringify(channel.gateShort)}, expected ${JSON.stringify(want.gateShort)}`);
    if (typeof channel.source !== "string" || !channel.source.startsWith("https://docs.cdp.coinbase.com/")) fail(`${key} has no Coinbase docs source`);
    if (typeof channel.quote !== "string" || channel.quote.trim() === "") fail(`${key} has no quoted docs sentence`);
  }

  const coinbaseMcp = channels.find((entry) => entry.key === "coinbaseMcp");
  const catalog = Array.isArray(coinbaseMcp?.catalogProviders) ? coinbaseMcp.catalogProviders : [];
  if (catalog.length !== 7) fail(`Coinbase MCP catalog has ${catalog.length} providers, R562 read 7`);
  for (const provider of EXPECTED_CATALOG) if (!catalog.includes(provider)) fail(`Coinbase MCP catalog omits ${provider}`);
  if (catalog.length !== new Set(catalog).size) fail("Coinbase MCP catalog repeats a provider");

  const settlement = record?.settlement ?? {};
  if (settlement.miniAppX402Rail !== false) fail("the record does not say there is no mini-app x402 rail");
  if (settlement.inWalletSettlementsInOnchainCounts !== true) fail("the record does not say in-wallet settlements are in the on-chain counts");
  if (settlement.walletAppTagOnchain !== false) fail("the record claims an on-chain wallet-app tag");
  if (settlement.hiddenInWalletDemandPool !== false) fail("the record claims a hidden in-wallet demand pool");
  if (!/already in the on-chain counts/.test(String(settlement.statement ?? ""))) fail("the settlement statement does not say already in the on-chain counts");
  return problems;
}

/** Every surface that carries the label must carry it, and must say the three channels and the settlement fact. */
export function checkSurfaces(root = ROOT) {
  const problems = [];
  for (const relative of SURFACES) {
    const path = resolve(root, relative);
    if (!existsSync(path)) {
      problems.push({ file: relative, problem: "surface is missing" });
      continue;
    }
    const text = readFileSync(path, "utf8");
    for (const violation of scanText(text, relative)) problems.push({ file: relative, problem: `${violation.rule}: "${violation.phrase}"` });
    if (relative.includes("CoinbaseWalletChannelsPanel") || relative.includes("coinbase-wallet-channels.ts")) {
      for (const marker of ["Wallet MCP", "Coinbase MCP", "useX402", "Bazaar", "curated catalog"]) {
        if (!text.includes(marker)) problems.push({ file: relative, problem: `does not name ${marker}` });
      }
    }
  }
  return problems;
}

export function main() {
  let record;
  try {
    record = JSON.parse(readFileSync(RECORD, "utf8"));
  } catch (error) {
    console.error(`coinbase-wallet-channels: cannot read ${RECORD}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const problems = checkRecord(record).map((problem) => ({ file: RECORD.replace(`${ROOT}/`, ""), problem }));
  problems.push(...checkSurfaces());

  const flag = process.argv.indexOf("--surface");
  if (flag >= 0) {
    const surface = process.argv[flag + 1];
    if (!surface || !existsSync(surface)) {
      console.error(`coinbase-wallet-channels: --surface ${surface ?? "(missing)"} is not a file`);
      process.exit(2);
    }
    for (const violation of scanText(readFileSync(surface, "utf8"), surface)) {
      problems.push({ file: surface, problem: `${violation.rule}: "${violation.phrase}"` });
    }
  }

  if (problems.length > 0) {
    console.error(`coinbase-wallet-channels: ${problems.length} problem(s)`);
    for (const { file, problem } of problems.slice(0, 20)) console.error(`  ${file} — ${problem}`);
    process.exit(1);
  }
  console.log(
    `coinbase-wallet-channels: ok  label "${PARTNER_LABEL}"; 3 channels with gates Bazaar listing / curated catalog (7 providers) / none; ` +
      "no mini-app x402 rail; in-wallet settlements already in the on-chain counts",
  );
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

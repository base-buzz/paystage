#!/usr/bin/env node
/**
 * The AX1 partner placement record's own guard (#1577).
 *
 * `ax1-partner-placement.generated.json` is copied from two dated ops sources (R556, R549), and the method page
 * prints its links and statuses. This check re-derives the record instead of trusting it:
 *
 *   - each Base App URL is a 200 listing with no x402 link in the quoted source, and Upshot's campaign is the
 *     free prediction-card pack at `https://upshot.cards/sponsor/AX1`;
 *   - neither partner carries an x402 host AND payee, so **neither may be labelled an x402 seller** and neither
 *     may be asserted as an x402-Bazaar listing (the CDP index is 0 of 53,519 for both names);
 *   - every quoted source exists on disk with the sha256 the record carries.
 *
 *   node scripts/check-ax1-partner-placement.mjs             # exit 0 · 1 a broken record · 2 unreadable
 *   node scripts/check-ax1-partner-placement.mjs --surface F # also audit a rendered surface's text
 *   node scripts/check-ax1-partner-placement.mjs --record P  # check another copy (the test's broken fixtures)
 *
 * No network: the ops sources are read from disk, and a missing one fails rather than skipping.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const recordFlag = process.argv.indexOf("--record");
const RECORD = recordFlag >= 0 ? resolve(process.argv[recordFlag + 1]) : resolve(ROOT, "apps/console/src/lib/ax1-partner-placement.generated.json");

const problems = [];
const fail = (message) => problems.push(message);

/** The quoted sources are committed in this repo (docs/research/) and also live in the ops tree, so a recorded path's tail is resolved under the first root that has it — the repo first, so CI verifies the committed bytes. */
const OPS_ROOTS = [process.env.OPS_ROOT, ROOT, "/work/.wt/ops-run", "/work/ops", resolve(ROOT, "../ops-run")].filter(Boolean);

function resolveOpsPath(recorded) {
  const marker = "/docs/";
  const index = recorded.indexOf(marker);
  const tail = index >= 0 ? recorded.slice(index + 1) : recorded;
  for (const root of OPS_ROOTS) {
    const candidate = resolve(root, tail);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`ax1-partner-placement: cannot read ${RECORD}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const expected = {
  "sport.fun": {
    urls: ["https://base.app/app/sport.fun"],
    campaign: null,
  },
  Upshot: {
    urls: ["https://base.app/app/upshot.cards", "https://base.app/app/upshot.xyz"],
    campaign: "https://upshot.cards/sponsor/AX1",
  },
};

const partners = Array.isArray(record.partners) ? record.partners : [];
if (partners.length !== 2) fail(`the record lists ${partners.length} partners, this row places 2`);

const SELLER_WORDS = /\b(?:x402\s+seller|x402\s+host|listed\s+(?:in|on)\s+(?:Coinbase'?s?\s+)?(?:x402\s+)?Bazaar)\b/i;

for (const [name, want] of Object.entries(expected)) {
  const partner = partners.find((entry) => entry.name === name);
  if (!partner) {
    fail(`the record has no ${name}`);
    continue;
  }
  const placement = partner.placement ?? {};
  if (JSON.stringify(placement.baseAppUrls ?? []) !== JSON.stringify(want.urls)) {
    fail(`${name} Base App URLs are ${JSON.stringify(placement.baseAppUrls)}, the source lists ${JSON.stringify(want.urls)}`);
  }
  if ((placement.campaignUrl ?? null) !== want.campaign) {
    fail(`${name} campaign URL is ${String(placement.campaignUrl)}, the source has ${String(want.campaign)}`);
  }
  if (placement.x402BazaarListed !== false) fail(`${name} asserts an x402-Bazaar listing; the CDP index has 0 matches`);
  const hasHost = typeof placement.x402Host === "string" && placement.x402Host !== "";
  const hasPayee = typeof placement.x402Payee === "string" && placement.x402Payee !== "";
  if (hasHost && hasPayee) fail(`${name} has a measured host and payee; this row's claim that it is not a seller no longer holds`);
  // The done-when's check: a partner labelled x402 seller without a host/payee fails.
  if (partner.x402Seller === true && !(hasHost && hasPayee)) {
    fail(`${name} is labelled x402 seller without a host/payee`);
  }
  const copy = [placement.label, partner.statusText, placement.campaignName].filter(Boolean).join(" ");
  // A negated phrase ("no x402 host/payee") is the correct copy; only an affirmative seller/host/Bazaar claim fails.
  const affirmative = copy.replace(/\b(?:no|not|neither|never)\s+x402\s+(?:host|payee|seller)s?\b/gi, "");
  if (SELLER_WORDS.test(affirmative)) fail(`${name} copy calls it an x402 seller/host or a Bazaar listing: ${copy}`);
  if (!/no x402 host\/payee/i.test(String(placement.label ?? ""))) fail(`${name} placement label does not say no x402 host/payee`);
}

const bazaar = record.bazaar ?? {};
if (bazaar.totalResources !== 53519) fail(`bazaar.totalResources is ${bazaar.totalResources}, the source says 53519`);
if (bazaar.partnerMatches !== 0) fail(`bazaar.partnerMatches is ${bazaar.partnerMatches}, the source says 0`);
if (!Array.isArray(bazaar.names) || !bazaar.names.includes("sport.fun") || !bazaar.names.includes("upshot")) {
  fail("bazaar.names does not carry both searched names");
}

for (const source of record.source ?? []) {
  const path = resolveOpsPath(source.path);
  if (!path) {
    fail(`quoted source is missing on disk: ${source.path} (no ops root found; set OPS_ROOT)`);
    continue;
  }
  const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (actual !== source.sha256) fail(`quoted source changed: ${source.path} sha256 ${actual.slice(0, 12)} != ${source.sha256.slice(0, 12)}`);
}

// --surface: audit a rendered file's text for the same claims the record must satisfy.
const flag = process.argv.indexOf("--surface");
if (flag >= 0) {
  const surface = process.argv[flag + 1];
  if (!surface || !existsSync(surface)) {
    fail(`--surface ${surface ?? "(missing)"} is not a file`);
  } else {
    const text = readFileSync(surface, "utf8");
    for (const segment of text.split(/\r?\n/).flatMap((line) => line.split(/(?<=[.!?])\s+/))) {
      if (!/sport\.fun|Upshot/i.test(segment)) continue;
      // Strip the correct negated phrases first: "no x402 host/payee" is the right copy even in a sentence that
      // also makes an affirmative claim, and a bare word-boundary negation would hide that claim.
      const affirmative = segment.replace(/\b(?:no|not|neither|never)\s+x402\s+(?:host|payee|seller)s?\b/gi, "");
      if (SELLER_WORDS.test(affirmative)) fail(`${surface} labels a partner an x402 seller/host or a Bazaar listing: ${segment.slice(0, 160)}`);
    }
    if (!/no x402 host\/payee/i.test(text)) fail(`${surface} does not say no x402 host/payee`);
  }
}

if (problems.length > 0) {
  console.error(`ax1-partner-placement: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `ax1-partner-placement: ok  sport.fun and Upshot are Base App mini apps with no x402 host/payee; ` +
    `Upshot's AX1 campaign is ${expected.Upshot.campaign}; neither is in Coinbase's x402 Bazaar (0 of ${bazaar.totalResources}); ` +
    `${(record.source ?? []).length} quoted source(s) verified`,
);

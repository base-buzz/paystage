#!/usr/bin/env node
/**
 * `/unclaimed` price-page guard (#699).
 *
 * The row asks for a published per-query band with its arithmetic, its fee-cap source, a hit-rate *assumption* and its
 * uncertainty, and an explicit "we take no share of recoveries". A page that renders all of those today can stop being true
 * tomorrow in ways no typecheck sees: a derived dollar figure gets typed in, the band drifts above the expected value it is
 * supposed to sit inside, the hit rate starts being called measured, or the page ships while nothing links to it.
 *
 * So this guard checks the four things the row is actually about:
 *
 *   1. **the inputs are the row's inputs** — 10–25 cents, 30%, $500–$2,000, 1–5%, with the two assumption labels present;
 *   2. **the arithmetic holds** — recomputed here from the JSON, independently of the page: the ceiling has to sit below the
 *      expected value at the *worst* corner, or the price has failed its own test;
 *   3. **nothing derived is typed on the page** — every dollar figure comes through `unclaimed-pricing.ts`, so editing the
 *      inputs moves the page instead of leaving a stale number behind;
 *   4. **the page is reachable and says the honest things** — sitemap, footer, llms.txt, canonical list, the statute's quote
 *      and read date, the not-yet-for-sale strip, and the no-share / no-licence sentences.
 *
 *   node scripts/check-unclaimed-pricing.mjs      # exit 0 clean · 1 a problem · 2 a source is unreadable
 *
 * Static: no network, no build. Runs in `ci-local` and in CI.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = {
  inputs: "apps/console/src/lib/unclaimed-pricing.json",
  lib: "apps/console/src/lib/unclaimed-pricing.ts",
  page: "apps/console/src/app/unclaimed/page.tsx",
  sitemap: "apps/console/src/app/sitemap.xml/route.ts",
  footer: "apps/console/src/app/page.tsx",
  llms: "apps/console/src/app/llms.txt/route.ts",
  canonical: "scripts/check-llms-txt.mjs",
};

const problems = [];
const notes = [];

/** A missing source is exit 2, not a pass and not a finding: the guard cannot judge what it cannot read. */
function read(relative) {
  const full = join(ROOT, relative);
  if (!existsSync(full)) {
    console.error(`check-unclaimed-pricing: cannot read ${relative}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

let inputs;
try {
  inputs = JSON.parse(read(PATHS.inputs));
} catch (error) {
  console.error(`check-unclaimed-pricing: ${PATHS.inputs} is not JSON — ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

const page = read(PATHS.page);
const lib = read(PATHS.lib);

/** 1. The inputs are the row's inputs, and the two soft numbers are labelled assumptions. */
const expected = {
  lowCents: 10,
  highCents: 25,
  capPercent: 30,
  recoveryLow: 500,
  recoveryHigh: 2000,
  hitLow: 1,
  hitHigh: 5,
};
const actual = {
  lowCents: inputs.price?.lowCents,
  highCents: inputs.price?.highCents,
  capPercent: inputs.feeCap?.percent,
  recoveryLow: inputs.assumptions?.recoveryUsd?.low,
  recoveryHigh: inputs.assumptions?.recoveryUsd?.high,
  hitLow: inputs.assumptions?.hitRate?.lowPercent,
  hitHigh: inputs.assumptions?.hitRate?.highPercent,
};
for (const [key, value] of Object.entries(expected)) {
  if (actual[key] !== value) problems.push(`${PATHS.inputs}: ${key} is ${JSON.stringify(actual[key])}, the row says ${value}`);
}
if (inputs.assumptions?.recoveryUsd?.status !== "assumption") {
  problems.push(`${PATHS.inputs}: recoveryUsd.status must be "assumption" — no claims-distribution source has been read`);
}
if (inputs.assumptions?.hitRate?.status !== "assumption") {
  problems.push(`${PATHS.inputs}: hitRate.status must be "assumption" — #700 found it unmeasured and #704 has not run`);
}
if (!/#704/.test(inputs.assumptions?.hitRate?.basis ?? "")) {
  problems.push(`${PATHS.inputs}: the hit rate's basis does not name #704, the measurement that would settle it`);
}

/** 2. The arithmetic, recomputed here. The row's lesson is the ceiling has to be inside the buyer's expected value. */
const priceLow = actual.lowCents / 100;
const priceHigh = actual.highCents / 100;
const ev = (hitRatePercent, recovery) => (actual.capPercent / 100) * recovery * (hitRatePercent / 100);
const worstEv = ev(actual.hitLow, actual.recoveryLow);
const bestEv = ev(actual.hitHigh, actual.recoveryHigh);

if (!(worstEv > 0) || !(bestEv > 0)) problems.push(`the expected value recomputes to ${worstEv}..${bestEv}, which cannot price anything`);
if (!(priceHigh < worstEv)) {
  problems.push(
    `the ${actual.highCents}¢ ceiling is not below the worst-corner expected value ($${worstEv.toFixed(2)}) — the band no longer sits inside the buyer's expected value`,
  );
}
// The page publishes 15x and 120x as its two placements; a change to any input moves these, and the page computes them,
// so this is a floor against an input set that turns the sentences false.
const floorFits = worstEv / priceLow;
const ceilingFits = bestEv / priceHigh;
if (!(floorFits >= 1) || !(ceilingFits >= 1)) {
  problems.push(`the band places at ${floorFits.toFixed(2)}x / ${ceilingFits.toFixed(2)}x — a multiplier below 1 is a price above the value`);
}
notes.push(
  `band ${actual.lowCents}–${actual.highCents}¢ · expected value $${worstEv.toFixed(2)}–$${bestEv.toFixed(2)} · ceiling is 1/${Math.round(1 / (priceHigh / worstEv))} of the worst corner`,
);

/** 3. The cap is quoted, not paraphrased, and carries a URL and a read date. */
const quote = inputs.feeCap?.quote ?? "";
if (!quote.includes(`${actual.capPercent} percent of the claimed amount`)) {
  problems.push(`${PATHS.inputs}: the quoted sentence does not carry "30 percent of the claimed amount" — quote the statute, do not paraphrase it`);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(inputs.feeCap?.readOn ?? "")) {
  problems.push(`${PATHS.inputs}: feeCap.readOn is not a YYYY-MM-DD read date`);
}
let statuteHost = "";
try {
  const url = new URL(inputs.feeCap?.url ?? "");
  statuteHost = url.hostname;
  if (!/^https:$/.test(url.protocol)) problems.push(`${PATHS.inputs}: the statute URL is not https`);
} catch {
  problems.push(`${PATHS.inputs}: feeCap.url is not a URL`);
}
if (statuteHost && statuteHost !== "www.leg.state.fl.us") {
  problems.push(`${PATHS.inputs}: the fee-cap source is ${statuteHost}, not the Florida Legislature's own site`);
}

/** 4. Nothing derived is typed on the page. A dollar or cent literal there is a number editing the inputs cannot move. */
if (!/from "@\/lib\/unclaimed-pricing"/.test(page)) problems.push(`${PATHS.page}: does not read its figures from @/lib/unclaimed-pricing`);
for (const literal of page.matchAll(/\$\d[\d,]*(?:\.\d+)?/g)) {
  problems.push(`${PATHS.page}: contains the literal ${literal[0]} — derived figures must be computed from the JSON, not typed`);
}
for (const literal of page.matchAll(/\b\d+¢/g)) {
  problems.push(`${PATHS.page}: contains the literal ${literal[0]} — the band must be rendered from PRICE, not typed`);
}
if (!/FEE_CAP\.quote/.test(page) || !/FEE_CAP\.url/.test(page) || !/FEE_CAP\.readOn/.test(page)) {
  problems.push(`${PATHS.page}: does not render the statute quote, its URL and its read date from FEE_CAP`);
}
if (!/priceLowUsd|priceHighUsd|CORNERS|BATCHES|WORST_EV_USD|BEST_EV_USD/.test(page)) {
  problems.push(`${PATHS.page}: renders none of the derived values — either the arithmetic is imported and unused, or it is typed in`);
}
// Comments may name a figure as prose ("a sixth of $1.50"); code may not carry one. Strip comments before looking.
const libCode = lib.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
if (/=\s*(?:1\.5|30(?:\.0+)?)\b|\$\{\s*1\.5/.test(libCode)) {
  problems.push(`${PATHS.lib}: a derived value (1.50 / 30.00) is assigned in code — derive it from the inputs`);
}

/** 5. The honest sentences the row names. Each one is a requirement, so each one is a string this guard can see. */
const required = [
  ["priced per query, never per hit", /per query, never per hit/i],
  ["the not-yet-for-sale strip", /not yet for sale/i],
  ["no share of any recovery", /take no share of any recovery/i],
  ["we receive no percentage of a recovery", /do not receive a percentage of anything recovered/i],
  ["the price input still labelled an assumption", /remains[\s\S]{0,60}an assumption/i],
  ["the measurement that was run", /#704/],
  ["the measured rate rendered from counts, not typed", /COUNTS\.hits/.test(page) && /COUNTS\.denominator/.test(page)],
  ["the separation sentence rendered from the measurement module", /PRICE_ASSUMPTION_STATUS/.test(page)],
  ["not legal advice", /not legal advice/i],
  ["no licensing, entity or access claim", /claim no us licence/i],
];
for (const [label, pattern] of required) {
  const ok = typeof pattern === "boolean" ? pattern : pattern.test(page);
  if (!ok) problems.push(`${PATHS.page}: missing ${label}`);
}
// The 1–5% is the *price input* and must never be dressed as measured, even after #704 ran: the measurement is a
// name-match rate for a different quantity, and the separation is asserted in the measurement module.
if (/1[–-]5%[^.]{0,40}(?:is|was) measured/i.test(page)) {
  problems.push(`${PATHS.page}: calls the 1–5% price input measured — it is a claim-probability assumption; #704 measured a name-match rate, a different quantity`);
}
const measurementLib = read("apps/console/src/lib/unclaimed-hit-rate.ts");
if (!/does not confirm or revise the price band's 1[–-]5% input/.test(measurementLib)) {
  problems.push("apps/console/src/lib/unclaimed-hit-rate.ts: the separation sentence does not say the measurement fails to confirm or revise the 1–5% input");
}

/** 6. Reachability: a page nothing links to is not published. */
const sitemap = read(PATHS.sitemap);
if (!sitemap.includes("https://paystage.xyz/unclaimed")) problems.push(`${PATHS.sitemap}: does not list /unclaimed`);
const footer = read(PATHS.footer);
if (!footer.includes('href="/unclaimed"')) problems.push(`${PATHS.footer}: the footer does not link /unclaimed`);
const llms = read(PATHS.llms);
if (!llms.includes("/unclaimed")) problems.push(`${PATHS.llms}: llms.txt does not list /unclaimed`);
const canonical = read(PATHS.canonical);
if (!canonical.includes('"/unclaimed"')) problems.push(`${PATHS.canonical}: /unclaimed is not in the canonical page list check-llms-txt enforces`);

if (problems.length > 0) {
  console.error(`check-unclaimed-pricing: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(1);
}

console.log(`check-unclaimed-pricing: clean — ${notes.join(" · ")}`);

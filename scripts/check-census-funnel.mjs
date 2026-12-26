#!/usr/bin/env node
/**
 * #1568 — the census funnel guard.
 *
 * The done-when is four rules, and this is the check that keeps each one true:
 *
 *   1. the page shows the five counts with the gap between them;
 *   2. the hosts with no `lastCheck` are called unchecked, not dead;
 *   3. "seller" is used only for the payee + 402 count (the price + 402 + payee step);
 *   4. a seller count over the census host count is refused.
 *
 *   node scripts/check-census-funnel.mjs                      # full guard
 *   node scripts/check-census-funnel.mjs --seller-count 4022  # exit 1 unless it is the seller count
 *   node scripts/check-census-funnel.mjs --seller-count FILE  # read a seller count from JSON
 *   node scripts/check-census-funnel.mjs --surface FILE       # exit 10 for a forbidden label
 *
 * The artifact is a copied snapshot of the ops funnel (`docs/state/census-funnel-2026-12-17.json`),
 * which this repo cannot re-derive without the census volume; the guard checks the copy's internal
 * arithmetic (each gap is the difference between consecutive counts), its wording, the component
 * and page wiring, and the seller-count rule. Offline: no network, no ops volume.
 *
 * Exit 0 every rule holds · 1 a rule fails or a seller count is refused · 2 unreadable input · 10 --surface refusal.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CENSUS_FUNNEL_SCHEMA,
  funnelArtifactProblems,
  funnelSurfaceProblems,
  sellerCountFromRecord,
  sellerCountProblems,
} from "./lib/census-funnel.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const index = argv.indexOf(`--${name}`);
  return index > -1 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : dflt;
};
const AS_JSON = argv.includes("--json");
const SURFACE = flag("surface", null);
const SELLER_COUNT_ARG = flag("seller-count", null);

const ARTIFACT = resolve(flag("artifact", join(ROOT, "apps/console/src/lib/census-funnel.generated.json")));
const MODEL = join(ROOT, "apps/console/src/lib/census-funnel.ts");
const COMPONENT = join(ROOT, "apps/console/src/components/board-site/CensusFunnel.tsx");
const PAGE = join(ROOT, "apps/console/src/app/board-site/sellers/page.tsx");

function fail(code, message) {
  if (AS_JSON) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(`check-census-funnel: ${message}`);
  process.exit(code);
}

function readText(path, label) {
  if (!existsSync(path)) fail(2, `${label} is missing: ${path}`);
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    fail(2, `cannot read ${label} ${path}: ${error?.message ?? error}`);
  }
}

function readJson(path, label) {
  const text = readText(path, label);
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(2, `${label} is not valid JSON: ${error?.message ?? error}`);
  }
}

const artifact = readJson(ARTIFACT, "census funnel artifact");
const hosts = artifact?.counts?.hosts;
const sellerCount = artifact?.seller?.count;

/* ── --seller-count: refuse anything that is not the seller count, and anything over the hosts ── */

if (SELLER_COUNT_ARG !== null) {
  let value;
  const maybeFile = resolve(process.cwd(), SELLER_COUNT_ARG);
  if (existsSync(maybeFile)) {
    value = sellerCountFromRecord(readJson(maybeFile, "seller count file"));
    if (value === null) fail(2, `${maybeFile} carries no seller count`);
  } else {
    value = SELLER_COUNT_ARG;
  }
  const problems = sellerCountProblems(value, { hosts, sellerCount });
  if (AS_JSON) console.log(JSON.stringify({ ok: problems.length === 0, sellerCount: value, hosts, expected: sellerCount, problems }, null, 2));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    console.error(`check-census-funnel: refused seller count ${SELLER_COUNT_ARG}`);
    process.exit(1);
  }
  if (!AS_JSON) console.log(`check-census-funnel: ${SELLER_COUNT_ARG} is the price + 402 + payee count (${sellerCount.toLocaleString("en-US")} of ${hosts.toLocaleString("en-US")} census hosts)`);
  process.exit(0);
}

/* ── --surface: a page or a text that prints the funnel ─────────────────────────────────────── */

if (SURFACE) {
  const file = resolve(process.cwd(), SURFACE);
  const text = readText(file, "surface");
  const problems = funnelSurfaceProblems(text, { label: file, hosts, sellerCount });
  if (AS_JSON) console.log(JSON.stringify({ ok: problems.length === 0, surface: file, problems }, null, 2));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    console.error(`check-census-funnel: ${problems.length} funnel-label problem(s) on ${file}`);
    process.exit(10);
  }
  if (!AS_JSON) console.log(`check-census-funnel: ${file} carries no seller-count or unchecked-dead label`);
  process.exit(0);
}

/* ── the full guard ─────────────────────────────────────────────────────────────────────────── */

const problems = [];
const facts = [];
const check = (condition, message) => {
  if (!condition) problems.push(message);
};

/* 1. The artifact's own arithmetic and wording. */
for (const problem of funnelArtifactProblems(artifact)) problems.push(`artifact: ${problem}`);
check(artifact.schema === CENSUS_FUNNEL_SCHEMA, `artifact schema is not ${CENSUS_FUNNEL_SCHEMA}`);

const steps = Array.isArray(artifact.steps) ? artifact.steps : [];
facts.push(`steps ${steps.map((step) => step.count).join(" → ")}`);
for (const step of steps) {
  facts.push(`${step.key}: ${step.gapFromPrevious === null ? "start" : `−${step.gapFromPrevious}`} (${step.source})`);
}

/* 2. The no-lastCheck hosts are called unchecked, not dead. */
check(artifact.unchecked?.notDead === true, "unchecked.notDead is not true");
check(/unchecked/i.test(String(artifact.unchecked?.sentence ?? "")), "unchecked.sentence does not say unchecked");
check(
  !/\bdead\b/i.test(String(artifact.unchecked?.sentence ?? "").replace(/\bnot\s+dead\b/gi, "")),
  "unchecked.sentence calls the hosts dead",
);

/* 3. "Seller" is used only for the payee + 402 count. */
check(artifact.seller?.count === steps.at(-1)?.count, "seller.count is not the all-three step");
check(artifact.seller?.step === "allThree", "seller.step is not allThree");
for (const forbidden of [artifact.counts?.hosts, artifact.counts?.answering402, artifact.counts?.priced, artifact.counts?.payee]) {
  check(artifact.seller?.count !== forbidden, `seller.count equals a non-seller count (${String(forbidden)})`);
}
const sellerSentence = String(artifact.seller?.sentence ?? "");
check(/price \+ 402 \+ payee|payee \+ 402/i.test(sellerSentence), "seller.sentence does not define the seller count as price + 402 + payee");
for (const problem of funnelSurfaceProblems(sellerSentence, { label: "seller.sentence", hosts, sellerCount })) problems.push(problem);

/* 4. A seller count over the census hosts is refused. */
for (const problem of sellerCountProblems(sellerCount, { hosts, sellerCount })) problems.push(`artifact.seller.count: ${problem}`);

/* 5. The model types the funnel and reads it from the committed mirror. */
const model = readText(MODEL, "census-funnel.ts");
check(/census-funnel\.generated\.json/.test(model), "census-funnel.ts does not read census-funnel.generated.json");
check(/export const CENSUS_FUNNEL/.test(model), "census-funnel.ts does not export CENSUS_FUNNEL");
check(/formatFunnelCount/.test(model) && /funnelGapLabel/.test(model), "census-funnel.ts does not format the counts and the gaps");
check(!/from\s+"\.\/census-funnel\.generated\.json"\s*\n\s*\/\/\s*ts-ignore/.test(model), "census-funnel.ts silences a type error over the mirror");

/* 6. The component renders every step with its count and gap, the unchecked sentence and the seller definition. */
const component = readText(COMPONENT, "CensusFunnel.tsx");
check(/CENSUS_FUNNEL\.steps\.map/.test(component), "CensusFunnel.tsx does not render one element per step");
check(/data-funnel-step=\{step\.key\}/.test(component), "CensusFunnel.tsx does not label each step");
check(/data-funnel-count=\{step\.count\}/.test(component), "CensusFunnel.tsx does not print each step's count");
check(/data-funnel-gap=\{step\.gapFromPrevious/.test(component), "CensusFunnel.tsx does not print the gap between steps");
check(/funnelGapLabel\(step\.gapFromPrevious\)/.test(component), "CensusFunnel.tsx does not use funnelGapLabel for the gap");
check(/data-census-unchecked-sentence/.test(component) && /CENSUS_FUNNEL\.unchecked\.sentence/.test(component), "CensusFunnel.tsx does not render the unchecked sentence");
check(/data-census-seller-definition/.test(component) && /CENSUS_FUNNEL\.seller\.definition/.test(component), "CensusFunnel.tsx does not render the seller definition");
check(/data-funnel-source/.test(component), "CensusFunnel.tsx does not print each step's source");
check(!/(?<![\w-])dead(?![\w-])/i.test(component.replace(/\bnot\s+dead\b/gi, "")), "CensusFunnel.tsx uses the word dead for the unchecked hosts");

/* 7. The sellers page renders it. */
const page = readText(PAGE, "sellers page");
check(/import \{ CensusFunnel \}/.test(page), "the sellers page does not import CensusFunnel");
check(/<CensusFunnel\s*\/>/.test(page), "the sellers page does not render CensusFunnel");

/* Every rendered sentence the component prints is checked for the seller and dead labels. */
const renderedCopy = [artifact.statement, artifact.unchecked?.sentence, artifact.unchecked?.note, artifact.seller?.definition, artifact.seller?.sentence, artifact.seller?.note]
  .filter((entry) => typeof entry === "string")
  .join(" ");
for (const problem of funnelSurfaceProblems(renderedCopy, { label: "rendered copy", hosts, sellerCount })) problems.push(problem);

if (AS_JSON) {
  console.log(JSON.stringify({ ok: problems.length === 0, artifact: ARTIFACT, steps: steps.map((step) => ({ key: step.key, count: step.count, gap: step.gapFromPrevious })), sellerCount, hosts, problems }, null, 2));
}
if (problems.length > 0) {
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  console.error(`check-census-funnel: ${problems.length} problem(s) — ${hosts?.toLocaleString("en-US")} hosts → ${sellerCount?.toLocaleString("en-US")} sellers`);
  process.exit(1);
}
if (!AS_JSON) {
  for (const fact of facts) console.log(`  ${fact}`);
  console.log(
    `check-census-funnel: 5 steps agree (${steps.map((step) => step.count.toLocaleString("en-US")).join(" → ")}); ` +
      `${artifact.unchecked.count.toLocaleString("en-US")} unchecked, not dead; seller = ${sellerCount.toLocaleString("en-US")} ≤ ${hosts.toLocaleString("en-US")} hosts`,
  );
}

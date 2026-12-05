#!/usr/bin/env node
/**
 * `/categories` guard (#702).
 *
 * The row asks for a published category ranking with, per category, its sample size, guarded ratio, buyer persona and
 * route — every figure derived from R63, and a category with no buyer labelled `no identified buyer` rather than
 * omitted. A page can render all of that today and stop being true tomorrow: a ratio gets typed, a row is dropped
 * because its buyer is missing, the transcription drifts from its citation, or the page ships with nothing linking to
 * it. None of those is visible to a typecheck.
 *
 * So this guard checks the four things the row is actually about:
 *
 *   1. **the transcription is well-formed** — seven ranked rows, integer sample sizes, stated shares in [0, 1], and a
 *      buyer/route that is either a real string or an explicit `null` with the source wording preserved;
 *   2. **the generated artefact re-derives** — `deriveRanking` is re-run here and compared to the committed bytes, so a
 *      typed ratio is red;
 *   3. **the citation is in the artefact** — the R63 path, table line range and quoted header travel into the JSON the
 *      page reads, so a reader can check the transcription against its source;
 *   4. **the page reads the artefact and says the label** — the route imports the generated model, uses the shared
 *      formatter, types no percent literal, and the sitemap advertises it.
 *
 *   node scripts/check-category-ranking.mjs      # exit 0 clean · 1 a problem · 2 a source is unreadable
 *
 * Static: no network, no build. Runs in `ci-local` and in CI.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { NO_IDENTIFIED_BUYER, deriveRanking, sourceProblems } from "./lib/category-ranking.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = {
  source: "scripts/fixtures/category-ranking.source.json",
  generated: "apps/console/src/lib/category-ranking.generated.json",
  lib: "apps/console/src/lib/category-ranking.ts",
  page: "apps/console/src/app/categories/page.tsx",
  sitemap: "apps/console/src/app/sitemap.xml/route.ts",
};

const problems = [];

function read(relative) {
  const full = join(ROOT, relative);
  if (!existsSync(full)) {
    console.error(`check-category-ranking: cannot read ${relative}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

function readJson(relative) {
  try {
    return JSON.parse(read(relative));
  } catch (error) {
    console.error(`check-category-ranking: ${relative} is not JSON — ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

const source = readJson(PATHS.source);
const generated = readJson(PATHS.generated);

for (const problem of sourceProblems(source)) problems.push(`source: ${problem}`);

let derived;
try {
  derived = deriveRanking(source);
} catch (error) {
  console.error(`check-category-ranking: ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

/** 1. The committed artefact must equal a fresh derivation, byte-for-byte in value. */
if (JSON.stringify(derived) !== JSON.stringify(generated)) {
  problems.push("the generated artefact does not equal a fresh derivation — run `node scripts/gen-category-ranking.mjs` and commit the result");
}

/** 2. Every ratio must re-derive from two published integers, and the stated share must round to it. */
for (const row of generated.categories ?? []) {
  if (row.guardedCount / row.sourcesCounted !== row.guardedRatio) {
    problems.push(`${row.id}: guardedRatio does not equal guardedCount / sourcesCounted`);
  }
  if (Math.round(row.guardedRatio * 100) !== row.guardedShareStatedPercent) {
    problems.push(`${row.id}: derived ratio rounds to ${Math.round(row.guardedRatio * 100)}% but R63 stated ${row.guardedShareStatedPercent}%`);
  }
  if (row.guardedShareStated <= 0 || row.guardedShareStated > 1) {
    problems.push(`${row.id}: stated share is outside (0, 1]`);
  }
}

/** 3. The citation must travel into the artefact the page reads. */
const citation = generated.source ?? {};
if (citation.path !== "/work/ops/docs/research/r63-category-ranking.md") problems.push("artefact source.path does not name the R63 markdown");
if (citation.tableLines !== "8-16") problems.push("artefact source.tableLines does not name the R63 table lines");
if (typeof citation.tableHeaderLine !== "string" || !citation.tableHeaderLine.includes("guarded")) {
  problems.push("artefact does not quote the R63 table header");
}
if (typeof citation.transcriptionNote !== "string" || !citation.transcriptionNote.includes("research markdown")) {
  problems.push("artefact does not say plainly that R63 exists only as a research markdown");
}

/** 4. A missing buyer must survive as an explicit value, never vanish from the published rows. */
const noBuyer = (generated.categories ?? []).filter((row) => row.buyerPersona === null);
if (noBuyer.length === 0) problems.push("no category has a null buyerPersona — the `no identified buyer` path is not exercised by the committed ranking");
for (const row of noBuyer) {
  if (typeof row.buyerStated !== "string" || row.buyerStated.trim().length === 0) problems.push(`${row.id}: a null persona must keep the source's buyer wording`);
  if (row.route === null && (typeof row.routeStated !== "string" || row.routeStated.trim().length === 0)) {
    problems.push(`${row.id}: a null route must keep the source's route wording`);
  }
}

/**
 * 5. The page must read the artefact, use the shared label/formatter, and type no percent literal. A percentage typed
 * into JSX is the exact failure this row exists to prevent: the published ratio would stop following the counts.
 */
const page = read(PATHS.page);
const lib = read(PATHS.lib);
if (!page.includes('from "@/lib/category-ranking"')) problems.push("the page does not import from @/lib/category-ranking");
if (!page.includes("CATEGORY_RANKING")) problems.push("the page does not read CATEGORY_RANKING from the generated artefact");
if (!page.includes("formatGuardedRatio")) problems.push("the page does not format ratios through formatGuardedRatio");
if (!page.includes("NO_IDENTIFIED_BUYER")) problems.push("the page does not render the NO_IDENTIFIED_BUYER label");
const typedPercent = page.match(/(?:^|[^-\w])(?:\d{1,3})%/);
if (typedPercent) problems.push(`the page types a percent literal (${typedPercent[0].trim()}) instead of deriving it`);
if (!lib.includes(NO_IDENTIFIED_BUYER)) problems.push(`the read-side model does not export the ${JSON.stringify(NO_IDENTIFIED_BUYER)} label`);

/** 6. Reachable: the route is advertised in the sitemap. */
const sitemap = read(PATHS.sitemap);
if (!sitemap.includes("/categories")) problems.push("the sitemap does not advertise /categories");

if (problems.length > 0) {
  console.error(`check-category-ranking: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(
  `check-category-ranking: ${generated.categories.length} categories, ${generated.totals.sourcesCounted} sources, ${generated.totals.guardedCount} guarded — ${noBuyer.length} row(s) carry ${JSON.stringify(NO_IDENTIFIED_BUYER)}`,
);

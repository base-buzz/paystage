#!/usr/bin/env node
/**
 * Publish the R63 category ranking as a committed JSON artefact (#702).
 *
 * R63 is a research markdown on the ops volume. There is no machine-readable copy of it, and CI has no `/work/ops`
 * mount, so the build cannot read the research file. `scripts/fixtures/category-ranking.source.json` is the
 * transcription: the table's seven rows, its stated guarded shares and sample sizes, the buyers and routes, and a
 * citation naming the source path and the exact table lines. This generator turns that transcription into the small
 * projection `apps/console/src/lib/category-ranking.generated.json`, which `/categories` renders.
 *
 * Every published number is computed by `scripts/lib/category-ranking.mjs`:
 * `guardedCount = round(guardedShareStated × sourcesCounted)` and `guardedRatio = guardedCount / sourcesCounted`.
 * The generated file keeps the stated share beside the derived ratio so a reader can check the transcription.
 *
 *   node scripts/gen-category-ranking.mjs           # write the generated projection
 *   node scripts/gen-category-ranking.mjs --check   # exit 10 when the committed bytes no longer re-derive
 *
 * `PAYSTAGE_CATEGORY_RANKING_SOURCE` overrides the source path. The tests use it to feed a doctored transcription,
 * which is how a missing buyer or a mismatched ratio is proven to fail rather than render.
 *
 * Exit 0 written/in step · 10 out of step · 2 the source is missing or invalid.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveRanking, sourceProblems } from "./lib/category-ranking.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "scripts/fixtures/category-ranking.source.json");
const OUT = join(ROOT, "apps/console/src/lib/category-ranking.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const sourcePath = process.env.PAYSTAGE_CATEGORY_RANKING_SOURCE
  ? resolve(process.env.PAYSTAGE_CATEGORY_RANKING_SOURCE)
  : SOURCE;

if (!existsSync(sourcePath)) {
  fail(2, `gen-category-ranking: no transcription at ${sourcePath} — R63's table must be committed as JSON before it can be published`);
}

let source;
try {
  source = JSON.parse(readFileSync(sourcePath, "utf8"));
} catch (error) {
  fail(2, `gen-category-ranking: ${sourcePath} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
}

const problems = sourceProblems(source);
if (problems.length > 0) {
  fail(2, `gen-category-ranking: ${sourcePath} is invalid:\n- ${problems.join("\n- ")}`);
}

let derived;
try {
  derived = deriveRanking(source);
} catch (error) {
  fail(2, `gen-category-ranking: ${error instanceof Error ? error.message : String(error)}`);
}

const bytes = `${JSON.stringify(derived, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(10, `gen-category-ranking: ${OUT.replace(`${ROOT}/`, "")} is missing — run \`node scripts/gen-category-ranking.mjs\``);
  const committed = readFileSync(OUT, "utf8");
  if (committed !== bytes) {
    fail(
      10,
      `gen-category-ranking: ${OUT.replace(`${ROOT}/`, "")} no longer re-derives from ${sourcePath.replace(`${ROOT}/`, "")} — a figure was typed, a row drifted, or the citation changed. Run \`node scripts/gen-category-ranking.mjs\` and commit the result.`,
    );
  }
  console.log(
    `gen-category-ranking: ${derived.categories.length} categories, ${derived.totals.sourcesCounted} sources, ${derived.totals.guardedCount} guarded re-derived from the committed transcription`,
  );
  process.exit(0);
}

writeFileSync(OUT, bytes);
console.log(`gen-category-ranking: wrote ${OUT.replace(`${ROOT}/`, "")} (${derived.categories.length} categories, ${derived.totals.sourcesCounted} sources)`);

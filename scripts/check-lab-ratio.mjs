#!/usr/bin/env node
/**
 * The guard for #1057: a `/lab` tile may render a percentage only from a typed pair or from a labelled fallback.
 *
 * The page used to parse every tile percentage out of the free-text `headline`. A row whose headline said 4/12 beside a
 * tally of 5/12 published one of them silently, and a non-ratio headline became a gap the page could not explain. The
 * contract now is:
 *
 *   - `summary.ratio = { numerator, denominator }` is written by `bin/probe-ingest.mjs` (ops tree) for every row whose
 *     headline is a ratio, and a disagreement refuses the row there;
 *   - the page calls `resolveRatio` once, which prefers `summary.ratio`, falls back to `ratioOf(headline)` **only when
 *     the pair is absent**, returns `mismatch` when they disagree, and `none` for a non-ratio headline;
 *   - the tile value comes from `ratioDisplay`, so a fallback carries the label "parsed from headline" in the markup,
 *     a mismatch renders "mismatch", and a non-ratio renders "no ratio" — never a zero.
 *
 * This check is static and offline. It loads the TypeScript module through the compiler already in the repo, runs the
 * fixtures that matter, and asserts the page cannot bypass the resolver with a raw `pct(...)` in the signal tile.
 *
 *   node scripts/check-lab-ratio.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  module: join(ROOT, "apps/console/src/lib/lab-ratio.ts"),
  page: join(ROOT, "apps/console/src/app/lab/page.tsx"),
  ingest: join(ROOT, "../ops/bin/probe-ingest.mjs"),
};

const problems = [];
const fail = (message) => problems.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    console.error(`lab-ratio: ${label} is missing at ${path}`);
    process.exit(2);
  }
  return readFileSync(path, "utf8");
};

const moduleSource = read(FILES.module, "the ratio module");
const page = read(FILES.page, "the /lab page");

/** Load the module the page actually imports, not a copy of its rules. */
let mod;
try {
  const js = ts.transpileModule(moduleSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
} catch (error) {
  console.error(`lab-ratio: the module could not be loaded — ${error.message}`);
  process.exit(2);
}

const expect = (condition, message) => {
  if (!condition) fail(message);
};
const displayOf = (headline, summary) => mod.ratioDisplay(mod.resolveRatio(headline, summary));

/** 1. 4/12 → 33%, and the typed pair is preferred. */
{
  const typed = mod.resolveRatio("4/12", { ratio: { numerator: 4, denominator: 12 } });
  expect(typed.kind === "typed", "a typed pair beside an agreeing headline must resolve as `typed`");
  const shown = mod.ratioDisplay(typed);
  expect(shown.value === "33%", `4/12 must render 33%, got ${JSON.stringify(shown.value)}`);
  expect(shown.source === "typed", "a typed percentage must be labelled `typed`");
}

/** 2. "4 of 12" with no ratio → labelled fallback. */
{
  const fallback = displayOf("4 of 12", {});
  expect(fallback.value === "33%", `"4 of 12" must render 33%, got ${JSON.stringify(fallback.value)}`);
  expect(fallback.source === "headline", "a fallback must identify itself as coming from the headline");
  expect(
    fallback.note === "parsed from headline",
    `the fallback label must be exactly "parsed from headline", got ${JSON.stringify(fallback.note)}`,
  );
  expect(
    moduleSource.includes('FALLBACK_LABEL = "parsed from headline"'),
    "the module must define the fallback label the markup renders",
  );
}

/** 3. A 4/12-vs-5/12 mismatch is refused/flagged, never chosen. */
{
  const mismatch = mod.resolveRatio("5/12", { ratio: { numerator: 4, denominator: 12 } });
  expect(mismatch.kind === "mismatch", "a headline that disagrees with the typed pair must resolve as `mismatch`");
  const shown = mod.ratioDisplay(mismatch);
  expect(shown.value === "mismatch", `a mismatch must not render a percentage, got ${JSON.stringify(shown.value)}`);
  expect(shown.note.includes("5/12") && shown.note.includes("4/12"), "the mismatch label must name both pairs");
  expect(mod.ratioPointOf("2026-12-13", "5/12", { ratio: { numerator: 4, denominator: 12 } }) === null, "a mismatch must not become a series point");
}

/** 4. A non-ratio headline renders "no ratio", never zero. */
{
  const none = mod.resolveRatio("discovery captured", {});
  expect(none.kind === "none", "a non-ratio headline must resolve as `none`");
  expect(mod.ratioDisplay(none).value === "no ratio", "a non-ratio headline must render \"no ratio\"");
  expect(mod.ratioPointOf("2026-12-13", "discovery captured", {}) === null, "a non-ratio row must not become a zero point");
}

/** 5. The page must go through the resolver and render its provenance beside the tile. */
expect(page.includes("resolveRatio("), "the page must call resolveRatio; it may not re-implement the precedence");
expect(!/\bratioOf\s*\(/.test(page), "the page must not call ratioOf directly — that is the unlabelled parse #1057 removes");
expect(page.includes("ratioDisplay("), "the page must render the tile value through ratioDisplay");
expect(
  page.includes("data-lab-ratio-source={display.source}"),
  "the tile must carry the ratio's provenance (typed / headline / mismatch / none) in the markup",
);
expect(
  page.includes("data-lab-ratio-note={display.note}"),
  "the tile must render the resolver's note, which is where the fallback label appears",
);
expect(!/pct\(latest\.value\)/.test(page), "the tile may not derive a percentage straight from the headline");

/**
 * The tile percentage may only come from `ratioDisplay`. In this page `pct(` has exactly two uses: its own definition and
 * the Delta's stored-point comparison. A third use is a new percentage that skipped the provenance rule.
 */
const pctUses = (page.match(/\bpct\(/g) ?? []).length;
expect(pctUses === 2, `the page must not render a tile percentage outside ratioDisplay (found ${pctUses} pct( uses, expected 2)`);

/**
 * 6. The writer side: the ops ingest must write the typed pair and refuse a disagreement. The file may be absent in a
 * checkout that does not mount the ops tree, so its absence is a skip with a printed reason, not a pass.
 */
if (existsSync(FILES.ingest)) {
  const ingest = read(FILES.ingest, "the ops ingest");
  expect(ingest.includes("ratio: typed"), "the ingest must write `ratio: typed` into the row summary");
  expect(ingest.includes("process.exit(4)"), "the ingest must refuse a mismatched row with its own exit code");
  expect(ingest.includes("typedRatioFor"), "the ingest must derive the pair from the source's typed fields");
  expect(ingest.includes("parseHeadlineRatio"), "the ingest must compare the headline with the typed pair");
} else {
  console.log("lab-ratio: ops tree not mounted — the ingest half of the guard was skipped, not passed");
}

if (problems.length > 0) {
  console.error("lab-ratio: the /lab ratio contract is not met:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log("lab-ratio: typed pair preferred, fallback labelled, mismatch flagged, non-ratio never zero");

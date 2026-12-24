#!/usr/bin/env node
/**
 * The guard for #1066 / R283: on the market surfaces, a render path may not write its own
 * fallback copy.
 *
 * R283 measured six phrasings for one condition across the market pages ("never run", "no
 * measurement yet", "could not read", "no comparable day", "history unavailable", "—"). Six ways
 * to say "missing" is why an honest zero and a gap are indistinguishable, and the reason a shared
 * renderer exists is that the rule is only as good as its enforcement: each panel that hand-rolls
 * its own sentence is a place the next one can drift.
 *
 * The canonical copy and the rule are in `apps/console/src/lib/figure-fallback.ts`, rendered by
 * `apps/console/src/components/Figure.tsx`. This check reads the files those surfaces render from
 * and fails when one of them holds a fallback literal of its own.
 *
 * **Scope.** The surfaces the row names: `/lab` and the two market panels, plus the helpers they
 * render from. A heading elsewhere that says "could not read" is prose about a page, not a figure
 * fallback, and is not this check's business.
 *
 * **What counts.** A string literal or JSX text node that *is* a fallback phrase (optionally
 * followed by more sentence: "controls failed — no figure"). A long explanatory sentence that
 * merely mentions one is not a copy of it.
 *
 * **What is exempt, and why:**
 *  - the two definition files (the canonical copy, and the component that renders it);
 *  - comment lines (the history is worth keeping; a doc comment quoting the old wording is not a
 *    render path);
 *  - `title=` / `aria-*` / `data-*` attributes, which are machine or tooltip labels, not the figure;
 *  - any line that reads the shared module (`FIGURE_COPY`, `figureView`, `reasonText`), because
 *    that is the component being used, not a copy of it.
 *
 *   node scripts/check-figure-fallbacks.mjs
 *   node scripts/check-figure-fallbacks.mjs --fixture <dir>   # dir/sources.json, exit code proving the rule
 *
 * Exit 0 no scoped render path carries its own fallback copy · 1 one was found · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The files that define the rule, not render with it. */
const DEFINITIONS = new Set([
  "apps/console/src/lib/figure-fallback.ts",
  "apps/console/src/components/Figure.tsx",
]);

/** The surfaces this row names, and the helpers they render from. */
const SCOPED_FILES = [
  "apps/console/src/app/lab/page.tsx",
  "apps/console/src/components/MarketObservatoryPanel.tsx",
  "apps/console/src/components/MarketSupplyPanel.tsx",
  "apps/console/src/components/MarketDemandPanel.tsx",
  "apps/console/src/components/MarketMovementPanel.tsx",
  "apps/console/src/components/board-site/MarketSections.tsx",
  "apps/console/src/lib/market-series.ts",
];

/** The fallback phrases, as a literal begins them. A phrase, not a word: "unknown" has real uses. */
const FALLBACK_PHRASES = [
  "never run",
  "no measurement yet",
  "no comparable day",
  "history unavailable",
  "window unknown",
  "no derived cut",
  "controls failed",
];

/** A line that legitimately mentions a phrase without being a copy of it. */
function exempt(line) {
  const trimmed = line.trim();
  if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return true;
  if (/(title|aria-label|aria-describedby|data-[a-z-]+)=/.test(trimmed)) return true;
  if (/FIGURE_COPY|figureView|reasonText/.test(trimmed)) return true;
  return false;
}

/** The text of a literal, or of a JSX text node, when it begins with a fallback phrase. */
function fallbackIn(line) {
  const literals = [
    ...[...line.matchAll(/["'`]([^"'`]*)["'`]/g)].map((match) => match[1]),
    ...[...line.matchAll(/>([^<>{}]+)</g)].map((match) => match[1]),
  ];
  for (const literal of literals) {
    const text = literal.trim();
    if (text.length > 90) continue; // a long sentence that mentions a phrase is not a copy of it
    for (const phrase of FALLBACK_PHRASES) {
      if (text.toLowerCase().startsWith(phrase)) return { phrase, text };
    }
    /* "could not read" is also ordinary prose about a page, so it counts only as the whole cell:
       the bare fallback a figure renders, never a sentence built around it. */
    if (/^could not read\.?$/i.test(text)) return { phrase: "could not read", text };
  }
  return null;
}

/** Every fallback copy in one file's text, with its 1-based line. */
export function findFallbackCopies(file, text) {
  const found = [];
  text.split("\n").forEach((line, index) => {
    if (exempt(line)) return;
    const hit = fallbackIn(line);
    if (hit) found.push({ file, line: index + 1, phrase: hit.phrase, source: line.trim() });
  });
  return found;
}

function main() {
  const fixtureIndex = process.argv.indexOf("--fixture");
  if (fixtureIndex !== -1) {
    const dir = process.argv[fixtureIndex + 1];
    if (!dir) {
      console.error("figure-fallbacks: --fixture needs a directory");
      return 2;
    }
    let sources;
    try {
      sources = JSON.parse(readFileSync(resolve(dir, "sources.json"), "utf8"));
    } catch (error) {
      console.error(`figure-fallbacks: the fixture is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const found = Object.entries(sources).flatMap(([file, text]) => findFallbackCopies(file, String(text)));
    if (found.length > 0) {
      for (const copy of found) console.error(`  · ${copy.file}:${copy.line} "${copy.phrase}" — ${copy.source}`);
      return 1;
    }
    console.log("figure-fallbacks: fixture clean");
    return 0;
  }

  const unreadable = SCOPED_FILES.filter((file) => !existsSync(resolve(ROOT, file)));
  if (unreadable.length > 0) {
    console.error(`figure-fallbacks: scoped file(s) missing, so the check cannot be trusted: ${unreadable.join(", ")}`);
    return 2;
  }
  const found = SCOPED_FILES.flatMap((file) => findFallbackCopies(file, readFileSync(resolve(ROOT, file), "utf8")));
  if (found.length > 0) {
    console.error(`figure-fallbacks: ${found.length} render path(s) carry their own fallback copy instead of @/components/Figure:`);
    for (const copy of found) console.error(`  · ${copy.file}:${copy.line} "${copy.phrase}" — ${copy.source}`);
    return 1;
  }
  console.log(`figure-fallbacks: ${SCOPED_FILES.length} market surface file(s), no render path carries its own fallback copy`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

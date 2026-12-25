#!/usr/bin/env node
/**
 * The figures-register guard (#1101).
 *
 * Fails (exit 10) when:
 *   (a) two register entries share a `label` with different tuples (`population/unit/window/source`);
 *   (b) a registered figure has no `data-figure="<id>"` placement on a scanned surface, or a
 *       scanned surface renders a `data-figure` that is not in the register;
 *   (c) a table column's cells resolve to more than one figure (the R311 locator is
 *       `data-figure` on the `<th>` and `data-row-key` on the `<tr>`; a cell-only id is a defect);
 *   (d) a literal `data-figure` id in the app tree is neither registered nor declared out of scope
 *       in `figure-definitions.mjs`, a declaration no longer matches what its file renders, or a
 *       registered id is placed on a surface the register does not scan (#1917).
 *
 * The scan reads the **components as well as the pages** (R309): the seven market panels that format
 * internally are in `scripts/lib/figure-definitions.mjs`'s `scanFiles`, so a panel that renders a
 * figure without its id cannot hide behind a page-level grep.
 *
 *   node scripts/check-figure-labels.mjs
 *   node scripts/check-figure-labels.mjs --fixture <dir>   # audit a fixture's register.json + sources.json
 *
 * Exit 0 every label is one definition and every figure is placed · 10 a definition/placement defect · 2 the register is unreadable.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { OUT_OF_SCOPE, SURFACES } from "./lib/figure-definitions.mjs";
import { auditFigureRegister, auditFigureScope, collectDynamicFigures, collectPlacements, collectTables } from "./lib/figure-labels.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = join(ROOT, "apps/console/src");
const REGISTER_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

/** Every source file under `apps/console/src`, as `relative path → text`, for the scope audit (#1917). */
function readAppTree() {
  const sources = {};
  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else if (/\.(tsx?|jsx?)$/.test(item.name)) sources[full.slice(ROOT.length + 1)] = readFileSync(full, "utf8");
    }
  };
  walk(APP_DIR);
  return sources;
}

/**
 * Audit a register against rendered source text. Exported so the test suite can drive the exact
 * rules with fixtures instead of a second copy of them.
 */
export function auditSources({ register, sources }) {
  const placements = [];
  const tables = [];
  const dynamic = [];
  for (const [file, text] of Object.entries(sources)) {
    placements.push(...collectPlacements(file, text));
    tables.push(...collectTables(file, text));
    dynamic.push(...collectDynamicFigures(file, text));
  }
  return auditFigureRegister({ entries: register.figures, placements, tables, dynamic });
}

/** `--fixture <dir>` holds `register.json` and `sources.json`; the CLI path proves the exit code, not just the rules. */
function readFixture(dir) {
  const register = JSON.parse(readFileSync(join(dir, "register.json"), "utf8"));
  const sources = JSON.parse(readFileSync(join(dir, "sources.json"), "utf8"));
  return { register, sources, files: Object.keys(sources).sort() };
}

function main() {
  let register;
  let sources;
  let files;

  const fixtureIndex = process.argv.indexOf("--fixture");
  if (fixtureIndex !== -1) {
    const dir = process.argv[fixtureIndex + 1];
    if (!dir) {
      console.error("figure-labels: --fixture needs a directory");
      return 2;
    }
    try {
      ({ register, sources, files } = readFixture(dir));
    } catch (error) {
      console.error(`figure-labels: the fixture is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  } else {
    if (!existsSync(REGISTER_FILE)) {
      console.error("figure-labels: the register is missing — run `node scripts/gen-figure-register.mjs`");
      return 2;
    }
    try {
      register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    } catch (error) {
      console.error(`figure-labels: the register is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    /** Scan the declared surfaces **and** every file the register says it scanned, so a new panel is not missed. */
    files = [...new Set([...SURFACES.flatMap((surface) => surface.scanFiles), ...(register.scanned ?? [])])].sort();
    sources = {};
    for (const file of files) {
      const full = join(ROOT, file);
      if (!existsSync(full)) {
        console.error(`figure-labels: scanned surface is missing — ${file}`);
        return 2;
      }
      sources[file] = readFileSync(full, "utf8");
    }
  }

  if (!Array.isArray(register.figures) || register.figures.length === 0) {
    console.error("figure-labels: the register holds no figures — an empty register cannot enforce anything");
    return 2;
  }

  const problems = auditSources({ register, sources });

  /**
   * #1917: the scope audit reads the whole app tree, not just the scanned surfaces, so a page that
   * invents a figure id cannot hide outside the register. Fixture mode has no tree to read.
   */
  let scopeSummary = "fixture: scope not audited";
  if (fixtureIndex === -1) {
    const outOfScope = register.scope?.outOfScope ?? OUT_OF_SCOPE;
    problems.push(
      ...auditFigureScope({
        entries: register.figures,
        sources: readAppTree(),
        outOfScope,
        scanned: files,
      }),
    );
    scopeSummary =
      `${register.scope?.scannedPages?.length ?? "?"} pages + ${register.scope?.components?.length ?? "?"} components of ` +
      `${register.scope?.appPages ?? "?"} app pages, ${outOfScope.length} file(s) declared out of scope`;
  }

  /** The generated register records its own placements; a mismatch means the register drifted from the tree. */
  for (const entry of register.figures) {
    if (!register.placements) break;
    const recorded = [...(register.placements?.[entry.id] ?? [])].sort();
    const fresh = collectPlacementsEntries(sources, entry.id);
    if (JSON.stringify(recorded) !== JSON.stringify(fresh)) {
      problems.push(`register placement for "${entry.id}" is stale — re-run \`node scripts/gen-figure-register.mjs\``);
    }
  }

  if (problems.length > 0) {
    console.error(`figure-labels: ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  · ${problem}`);
    return 10;
  }

  console.log(
    `figure-labels: ${register.figures.length} figures, ${new Set(register.figures.map((entry) => entry.label)).size} distinct labels, ` +
      `${Object.values(register.placements ?? {}).flat().length} placements across ${files.length} scanned files; every label is one definition and every figure is placed. ` +
      `Scope: ${scopeSummary}.`,
  );
  return 0;
}

function collectPlacementsEntries(sources, id) {
  const out = new Set();
  for (const [file, text] of Object.entries(sources)) {
    if (collectPlacements(file, text).some((placement) => placement.id === id)) out.add(file);
  }
  return [...out].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

#!/usr/bin/env node
/**
 * Generate the figures register (#1101) from the pages' data files.
 *
 * The register is **not typed**. `scripts/lib/figure-definitions.mjs` names, per published figure,
 * the committed data file and the field the figure is rendered from; this script reads those files,
 * resolves the field (a missing field is a hard failure, not a blank), derives the window and source
 * from the capture's own metadata, and writes one sorted entry per figure:
 *
 *   { id, label, population, unit, unitId, incomparable?, rows, window, source, page }
 *
 * `rows` is #1103: every registered column emits a `unitId` per row, so a column whose rows mix
 * units fails `check-figure-units.mjs` unless it is declared `incomparable: true` (and then every
 * row must render its own unit). An unmapped unit is published as "not published as one unit" and
 * kept, never dropped.
 *
 * It also records where each id is placed (`data-figure="<id>"` on the scanned surfaces) and hashes
 * the data files it read, so the committed register cannot drift by hand.
 *
 *   node scripts/gen-figure-register.mjs            # write the register
 *   node scripts/gen-figure-register.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Exit 0 wrote/checked · 1 a data field is missing or the artefact drifted · 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SURFACES, REGISTER_FIELDS } from "./lib/figure-definitions.mjs";
import { collectPlacements, resolvePath } from "./lib/figure-labels.mjs";
import { NOT_ONE_UNIT, UNKNOWN_UNIT_ID, publishedUnit, rowsFor } from "./lib/figure-units.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

const readText = (file) => readFileSync(join(ROOT, file), "utf8");
const readJson = (file) => JSON.parse(readText(file));

/** `apps/console/src/lib/x.json` → `{"file": ..., "sha256": ...}` for the register's provenance block. */
function digest(file) {
  return { file, sha256: createHash("sha256").update(readFileSync(join(ROOT, file))).digest("hex") };
}

export function buildRegister({ surfaces = SURFACES } = {}) {
  const entries = [];
  const placements = {};
  const dataFiles = new Set();
  const scannedFiles = new Set();
  const problems = [];

  for (const surface of surfaces) {
    const contextData = readJson(surface.dataFile);
    dataFiles.add(surface.dataFile);
    const context = surface.context ? surface.context(contextData) : { window: null, source: null };

    for (const figure of surface.figures) {
      const dataFile = figure.dataFile ?? surface.dataFile;
      if (figure.dataFile) dataFiles.add(dataFile);
      const data = dataFile === surface.dataFile ? contextData : readJson(dataFile);

      let value;
      if (typeof figure.field === "string") {
        value = resolvePath(data, figure.field);
        if (value === undefined) {
          problems.push(`${surface.surface}/${figure.id}: field "${figure.field}" is missing from ${dataFile}`);
        }
      }

      /**
       * #1103: the column keeps its display `unit`, and every row carries the `unitId` equality is
       * tested on. An unmapped unit is published as "not published as one unit" rather than
       * dropped; `unitSource` keeps the string we could not map, so nothing is silent.
       */
      const published = publishedUnit(figure.unit);
      const entry = {
        id: figure.id,
        label: figure.label,
        population: figure.population,
        unit: published.unitLabel,
        unitId: published.unitId,
        ...(figure.incomparable === true ? { incomparable: true } : {}),
        ...(published.unitId === UNKNOWN_UNIT_ID ? { unitLabel: NOT_ONE_UNIT, unitSource: figure.unit } : {}),
        rows: rowsFor(figure, value),
        window: figure.window ?? context.window,
        source: figure.source ?? context.source,
        page: surface.page,
      };
      for (const field of REGISTER_FIELDS) {
        if (typeof entry[field] !== "string" || entry[field].trim() === "") {
          problems.push(`${surface.surface}/${figure.id}: ${field} is empty — the tuple is the definition and may not be blank`);
        }
      }
      if (figure.incomparable === true && typeof figure.rows !== "function") {
        problems.push(
          `${surface.surface}/${figure.id}: incomparable columns need a rows() function so each row can carry its own unit`,
        );
      }
      entries.push({ ...entry, value });
      placements[figure.id] = [];
    }

    for (const file of surface.scanFiles) {
      scannedFiles.add(file);
      const text = readText(file);
      for (const placement of collectPlacements(file, text)) {
        const owner = surface.figures.find((figure) => figure.id === placement.id);
        if (owner) placements[owner.id].push(file);
      }
    }
  }

  if (problems.length > 0) {
    const error = new Error(`figure-register: ${problems.length} definition problem(s)\n${problems.map((p) => `  · ${p}`).join("\n")}`);
    error.problems = problems;
    throw error;
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  for (const id of Object.keys(placements)) placements[id] = [...new Set(placements[id])].sort();

  const record = {
    schema: "paystage-figure-register/v1",
    note: "Generated by scripts/gen-figure-register.mjs from the pages' data files. Do not edit by hand.",
    data: [...dataFiles].sort().map(digest),
    scanned: [...scannedFiles].sort(),
    figures: entries.map(({ value, ...entry }) => entry),
    placements: Object.fromEntries(Object.keys(placements).sort().map((id) => [id, placements[id]])),
  };
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let built;
  try {
    built = buildRegister();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(error?.problems ? 1 : 2);
  }

  const check = process.argv.includes("--check");
  if (check) {
    if (!existsSync(OUTPUT_FILE)) {
      console.error("figure-register: the register is missing — run `node scripts/gen-figure-register.mjs`");
      process.exit(1);
    }
    const published = readFileSync(OUTPUT_FILE, "utf8");
    if (published !== built.text) {
      console.error("figure-register: the committed register does not re-derive from the data files");
      console.error("figure-register: re-run `node scripts/gen-figure-register.mjs` and review the diff");
      process.exit(1);
    }
    console.log(`figure-register: ok — ${built.record.figures.length} figures, ${Object.values(built.record.placements).flat().length} placements, ${built.record.data.length} data files`);
    process.exit(0);
  }

  writeFileSync(OUTPUT_FILE, built.text);
  console.log(
    `figure-register: wrote ${built.record.figures.length} figures across ${new Set(built.record.figures.map((entry) => entry.page)).size} pages ` +
      `(${Object.values(built.record.placements).flat().length} placements)`,
  );
}

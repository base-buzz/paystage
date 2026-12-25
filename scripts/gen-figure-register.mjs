#!/usr/bin/env node
/**
 * Generate the figures register (#1101) from the pages' data files.
 *
 * The register is **not typed**. `scripts/lib/figure-definitions.mjs` names, per published figure,
 * the committed data file and the field the figure is rendered from; this script reads those files,
 * resolves the field (a missing field is a hard failure, not a blank), derives the window and source
 * from the capture's own metadata, and writes one sorted entry per figure:
 *
 *   { id, label, population, unit, unitId, incomparable?, rows, window, source, page,
 *     value, valueFrom }
 *
 * `value` is #1917: the figure's resolved value, stored in the register instead of dropped at the
 * render boundary, and `valueFrom` is the `{file, field, sha256}` it came from. A figure rendered
 * from a live source rather than a committed file stores `value: null` and `valueFrom: null`; the
 * register says how many of each rather than pretending every value is a file read. `--check`
 * re-resolves each stored value against its file and fails by id when one disagrees.
 *
 * `rows` is #1103: every registered column emits a `unitId` per row, so a column whose rows mix
 * units fails `check-figure-units.mjs` unless it is declared `incomparable: true` (and then every
 * row must render its own unit). An unmapped unit is published as "not published as one unit" and
 * kept, never dropped.
 *
 * It also records where each id is placed (`data-figure="<id>"` on the scanned surfaces), the
 * register's scope (which app pages and components it covers, and what is declared out of it), and
 * hashes the data files it read, so the committed register cannot drift by hand.
 *
 *   node scripts/gen-figure-register.mjs            # write the register
 *   node scripts/gen-figure-register.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Exit 0 wrote/checked · 1 a data field is missing or the artefact drifted · 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { OUT_OF_SCOPE, SURFACES, REGISTER_FIELDS } from "./lib/figure-definitions.mjs";
import { collectPlacements, resolvePath } from "./lib/figure-labels.mjs";
import { NOT_ONE_UNIT, UNKNOWN_UNIT_ID, publishedUnit, rowsFor } from "./lib/figure-units.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

const readText = (file) => readFileSync(join(ROOT, file), "utf8");
const readJson = (file) => JSON.parse(readText(file));

/** `apps/console/src/lib/x.json` → its sha256; the value's provenance and the drift guard are the same hash. */
const sha256 = (file) => createHash("sha256").update(readFileSync(join(ROOT, file))).digest("hex");

/** `apps/console/src/lib/x.json` → `{"file": ..., "sha256": ...}` for the register's provenance block. */
function digest(file) {
  return { file, sha256: sha256(file) };
}

/** `apps/console/src/app/**\/page.tsx` count, so the scope statement is derived and cannot drift from the tree. */
function appPageCount() {
  const dir = join(ROOT, "apps/console/src/app");
  let count = 0;
  const walk = (current) => {
    for (const item of readdirSync(current, { withFileTypes: true })) {
      if (item.isDirectory()) walk(join(current, item.name));
      else if (item.name === "page.tsx") count += 1;
    }
  };
  walk(dir);
  return count;
}

/**
 * The register's scope (#1917), derived: the pages it scans, the components it scans, the app's
 * total page count, and the ids declared out of scope with a reason.
 */
function scopeOf(surfaces) {
  const scanned = surfaces.flatMap((surface) => surface.scanFiles);
  const pages = [...new Set(surfaces.map((surface) => surface.page))].sort();
  const scannedPages = [...new Set(scanned.filter((file) => file.endsWith("/page.tsx")))].sort();
  const components = [...new Set(scanned.filter((file) => !file.endsWith("/page.tsx")))].sort();
  const total = appPageCount();
  return {
    statement:
      `The register covers ${scannedPages.length} app pages and ${components.length} components, rendering ${pages.length} routes ` +
      `(${pages.join(", ")}). The other ${total - scannedPages.length} of the app's ${total} pages are out of scope: each is either ` +
      "declared below with the ids it renders, or has no literal data-figure id. A page becomes a figure surface by being scanned, not by reusing an id.",
    pages,
    scannedPages,
    components,
    appPages: total,
    outOfScope: OUT_OF_SCOPE,
  };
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
      /**
       * #1917: the value is stored, not dropped. A figure with a committed field has a file to
       * compare against; one without is rendered from a live source and says so with null.
       */
      const valueFrom =
        value === undefined || typeof figure.field !== "string"
          ? null
          : { file: dataFile, field: figure.field, sha256: sha256(dataFile) };
      entries.push({ ...entry, value: value ?? null, valueFrom });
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
    scope: scopeOf(surfaces),
    data: [...dataFiles].sort().map(digest),
    scanned: [...scannedFiles].sort(),
    figures: entries,
    placements: Object.fromEntries(Object.keys(placements).sort().map((id) => [id, placements[id]])),
  };
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

/**
 * #1917: compare every stored value to the file it names. The register's `--check` used to prove
 * only that the artefact re-derives; this names each figure whose stored value no longer matches
 * its data file, so a hand edit or a half-updated capture fails by id instead of as a text diff.
 */
export function auditValues(entries) {
  const problems = [];
  for (const entry of entries) {
    if (entry?.valueFrom === null || entry?.valueFrom === undefined) {
      if (entry?.value !== null) problems.push(`${entry?.id}: a value with no valueFrom cannot be checked against a file`);
      continue;
    }
    const { file, field } = entry.valueFrom;
    let data;
    try {
      data = readJson(file);
    } catch (error) {
      problems.push(`${entry.id}: valueFrom file ${file} is unreadable — ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const fresh = resolvePath(data, field);
    if (fresh === undefined) problems.push(`${entry.id}: valueFrom field "${field}" is missing from ${file}`);
    else if (JSON.stringify(fresh) !== JSON.stringify(entry.value)) {
      problems.push(`${entry.id}: stored value ${JSON.stringify(entry.value)} ≠ ${file} ${field} ${JSON.stringify(fresh)}`);
    }
  }
  return problems;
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
      /* Name the figures whose stored value disagrees with its file before falling back to a text diff. */
      let committed = null;
      try {
        committed = JSON.parse(published);
      } catch {
        /* unreadable register: the drift message below is the whole story */
      }
      const mismatches = Array.isArray(committed?.figures) ? auditValues(committed.figures) : [];
      if (mismatches.length > 0) {
        console.error(`figure-register: ${mismatches.length} stored value(s) do not match their data file:`);
        for (const mismatch of mismatches) console.error(`  · ${mismatch}`);
      } else {
        console.error("figure-register: the committed register does not re-derive from the data files");
      }
      console.error("figure-register: re-run `node scripts/gen-figure-register.mjs` and review the diff");
      process.exit(1);
    }
    const withValue = built.record.figures.filter((entry) => entry.valueFrom !== null).length;
    console.log(
      `figure-register: ok — ${built.record.figures.length} figures (${withValue} values checked against their files, ` +
        `${built.record.figures.length - withValue} live-source values with no file), ` +
        `${Object.values(built.record.placements).flat().length} placements, ${built.record.data.length} data files, ` +
        `${built.record.scope.scannedPages.length} pages + ${built.record.scope.components.length} components of ${built.record.scope.appPages} app pages`,
    );
    process.exit(0);
  }

  writeFileSync(OUTPUT_FILE, built.text);
  console.log(
    `figure-register: wrote ${built.record.figures.length} figures across ${new Set(built.record.figures.map((entry) => entry.page)).size} pages ` +
      `(${Object.values(built.record.placements).flat().length} placements, ${built.record.scope.scannedPages.length} pages + ` +
      `${built.record.scope.components.length} components of ${built.record.scope.appPages} app pages)`,
  );
}

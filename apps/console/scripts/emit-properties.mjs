#!/usr/bin/env node
/**
 * Emit the four editorial facts on `/properties` from the property record, never from JSX (#992).
 *
 *   node apps/console/scripts/emit-properties.mjs                 # fixture → src/lib/properties.generated.json
 *   node apps/console/scripts/emit-properties.mjs --check         # exit 1 when the committed artefact is stale
 *   node apps/console/scripts/emit-properties.mjs --from-ops /work/ops
 *   node apps/console/scripts/emit-properties.mjs --from-ops /work/ops --check
 *
 * The reading lives in `scripts/lib/properties-sources.mjs`. The ops records are not in the public repo (the 2026-12-12
 * commit removed plans from the public tree), so the emitter reads the checked-in fixture
 * `scripts/fixtures/properties-records.json` by default; `--from-ops` re-derives that fixture from the mounted ops tree,
 * and `--from-ops … --check` fails when the fixture has drifted from the records it copied.
 *
 * A missing success sentence is not a reason to stop the build: the row renders `missing` and names the fact. A missing
 * *source* is a reason to stop, because an artefact with no provenance would be a table of values nobody can trace.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveProperties, readOpsRecords } from "../../../scripts/lib/properties-sources.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const DEFAULT_FIXTURE = join(ROOT, "../../scripts/fixtures/properties-records.json");
const DEFAULT_OUT = join(ROOT, "src/lib/properties.generated.json");

const argv = process.argv.slice(2);
const flag = (name) => {
  const index = argv.indexOf(`--${name}`);
  return index > -1 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : null;
};
const CHECK = argv.includes("--check");
const FIXTURE = flag("fixture") ?? DEFAULT_FIXTURE;
const OUT = flag("out") ?? DEFAULT_OUT;
const FROM_OPS = argv.includes("--from-ops") ? flag("from-ops") ?? "/work/ops" : null;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(
      `properties: ${path} is not readable JSON — ${error instanceof Error ? error.message : String(error)}. ` +
        "Refusing to emit an unfounded table.",
    );
    process.exit(2);
  }
}

let fixture;
if (FROM_OPS) {
  if (!existsSync(join(FROM_OPS, "docs/plan/properties"))) {
    console.error(`properties: ${FROM_OPS} has no docs/plan/properties — the ops tree is not mounted`);
    process.exit(2);
  }
  fixture = readOpsRecords(FROM_OPS);
  const text = `${JSON.stringify(fixture, null, 2)}\n`;
  if (CHECK) {
    const committed = existsSync(FIXTURE) ? readFileSync(FIXTURE, "utf8") : "";
    if (committed !== text) {
      console.error(
        `properties: ${FIXTURE} has drifted from ${FROM_OPS} — re-run with --from-ops ${FROM_OPS} to refresh it`,
      );
      process.exit(1);
    }
    console.log(`properties: the fixture matches the record at ${FROM_OPS} (${fixture.properties.length} properties)`);
    process.exit(0);
  }
  mkdirSync(dirname(FIXTURE), { recursive: true });
  writeFileSync(FIXTURE, text);
  console.log(`properties: wrote ${FIXTURE} — ${fixture.properties.length} properties from ${FROM_OPS}`);
  process.exit(0);
}

fixture = readJson(FIXTURE);
if (!Array.isArray(fixture.properties) || fixture.properties.length === 0) {
  console.error(`properties: ${FIXTURE} has no properties — refusing to emit an empty table`);
  process.exit(2);
}

let artefact;
try {
  artefact = deriveProperties(fixture);
} catch (error) {
  console.error(`properties: derivation failed — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const text = `${JSON.stringify(artefact, null, 2)}\n`;
const missing = artefact.counts.missingFacts;
const summary = `${artefact.counts.properties} properties · ${missing} missing fact${missing === 1 ? "" : "s"}`;

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`properties: ${OUT} is missing — /properties would not compile`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") !== text) {
    console.error(`properties: ${OUT} does not match the record — re-run this script`);
    process.exit(1);
  }
  console.log(`properties: src/lib/properties.generated.json matches the record (${summary})`);
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, text);
console.log(`properties: wrote src/lib/properties.generated.json — ${summary}`);

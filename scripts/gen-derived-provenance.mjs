#!/usr/bin/env node
/**
 * Write the provenance sidecar the two derived endpoints serve — #964.
 *
 * `apps/console/src/lib/derived-provenance.generated.json` carries, for each endpoint, the artefact path,
 * the **sha256 of that artefact's committed bytes** (first 12 hex) and the read date taken from the
 * artefact's own date field. It is generated rather than typed, and `apps/console` runs this script in
 * `prebuild`, so the version in a build is the version of the bytes that build bundled.
 *
 *   node scripts/gen-derived-provenance.mjs             # write the sidecar
 *   node scripts/gen-derived-provenance.mjs --check     # exit 1 when the committed copy is out of step
 *   node scripts/gen-derived-provenance.mjs --check --root /tmp/copy   # same, against a copied tree
 *
 * Exit 0 written/in step · 1 the committed copy is stale · 2 an artefact is missing or undated.
 *
 * The `--root` flag exists for the negative proof: copy the tree, flip one byte in an artefact, and the
 * hash assertion must go red. It changes where files are read and compared, never how they are hashed.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { OUTPUT, ProvenanceError, renderDerivedProvenance } from "./lib/derived-provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const rootFlag = args.indexOf("--root");
const SCRATCH_ROOT = rootFlag >= 0 ? resolve(ROOT, args[rootFlag + 1] ?? "") : ROOT;

let expected;
try {
  expected = renderDerivedProvenance(SCRATCH_ROOT);
} catch (error) {
  if (error instanceof ProvenanceError) {
    console.error(`derived-provenance: ${error.message}`);
    process.exit(2);
  }
  throw error;
}

const out = join(SCRATCH_ROOT, OUTPUT);

if (CHECK) {
  if (!existsSync(out)) {
    console.error(`derived-provenance: no committed sidecar at ${OUTPUT} — run scripts/gen-derived-provenance.mjs`);
    process.exit(1);
  }
  const committed = readFileSync(out, "utf8");
  if (committed !== expected) {
    console.error(`derived-provenance: ${OUTPUT} is out of step with the artefact bytes`);
    const want = JSON.parse(expected).endpoints;
    const got = JSON.parse(committed).endpoints ?? {};
    for (const [path, block] of Object.entries(want)) {
      const stored = got[path];
      if (!stored) console.error(`  ${path}: no block committed`);
      else if (stored.version !== block.version) console.error(`  ${path}: version ${stored.version} != ${block.version} (${block.source})`);
      else if (stored.readDate !== block.readDate) console.error(`  ${path}: readDate ${stored.readDate} != ${block.readDate}`);
      else if (stored.source !== block.source) console.error(`  ${path}: source ${stored.source} != ${block.source}`);
    }
    console.error("  run: node scripts/gen-derived-provenance.mjs");
    process.exit(1);
  }
  console.log(`derived-provenance: ${Object.keys(JSON.parse(expected).endpoints).length} endpoints in step with their artefacts`);
  process.exit(0);
}

writeFileSync(out, expected);
const blocks = JSON.parse(expected).endpoints;
console.log(`derived-provenance: wrote ${OUTPUT}`);
for (const [path, block] of Object.entries(blocks)) {
  console.log(`  ${path}  ${block.version}  ${block.readDate}  ${block.source}`);
}

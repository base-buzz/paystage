#!/usr/bin/env node
// Emit the Worker-bundled mirror of the RecordSeal catalogue manifest.
//
//   node apps/recordseal/catalog/emit-api-catalog.mjs
//
// The API Worker has no filesystem, so GET /v1/catalog serves the rows from a generated
// JSON mirror of manifest.jsonl. The manifest is the source of truth: this script refuses
// to write an empty or duplicate-key file, and apps/recordseal/api/tests/catalog.test.mjs
// asserts the endpoint's rows and fields still agree with manifest.jsonl.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, "manifest.jsonl");
const TARGET = join(HERE, "..", "api", "src", "routes", "catalog.manifest.json");

const rows = readFileSync(MANIFEST, "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`manifest.jsonl:${index + 1}: invalid JSON (${error.message})`);
    }
  });

if (rows.length === 0) throw new Error("manifest.jsonl is empty");
const seen = new Set();
for (const [index, row] of rows.entries()) {
  const key = `${row.source_id}\u0000${row.jurisdiction}`;
  if (seen.has(key)) throw new Error(`manifest.jsonl row ${index}: duplicate (source_id, jurisdiction) ${key}`);
  seen.add(key);
}

mkdirSync(dirname(TARGET), { recursive: true });
writeFileSync(TARGET, `${JSON.stringify(rows, null, 2)}\n`);
console.log(`wrote ${rows.length} catalogue rows to ${TARGET}`);

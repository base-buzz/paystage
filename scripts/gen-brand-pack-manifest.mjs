#!/usr/bin/env node
/**
 * Write `brand/pack-manifest.json`: the zip's file table, measured from the zip.
 *
 * `/brand` renders this file instead of a hand-written list, and `check-brand-assets.mjs` rebuilds
 * the same table from a fresh archive and fails when the committed copy differs. So there is one
 * table: the one the download and the page both describe.
 *
 * The archive is assembled here from `brand/` with the exact builder the Worker route uses
 * (`scripts/lib/brand-pack.mjs`), then read back with `readStoreZip` so the dimensions come from
 * the bytes a browser would download, not from the generator's constants.
 *
 *   node scripts/gen-brand-pack-manifest.mjs
 *
 * Exit 0 wrote the manifest · 1 an input is missing or the archive cannot be built.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PACK_EMBEDDED_NAMES } from "./lib/brand-catalogue.mjs";
import { PACK_VERSION_DATE, buildBrandPack, readStoreZip } from "./lib/brand-pack.mjs";
import { buildPackManifest } from "./lib/brand-pack-manifest.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = "brand/pack-manifest.json";

const brand = JSON.parse(readFileSync(join(ROOT, "brand/brand.json"), "utf8"));
const files = {};
for (const name of PACK_EMBEDDED_NAMES) {
  files[name] = readFileSync(join(ROOT, "brand", name));
}

const entries = readStoreZip(buildBrandPack({ brand, files, versionDate: PACK_VERSION_DATE }));
const manifest = buildPackManifest(PACK_VERSION_DATE, entries);
writeFileSync(join(ROOT, OUT), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`brand-pack-manifest: ${manifest.entryCount} entries measured from the archive -> ${OUT}`);
console.log(`brand-pack-manifest: version ${manifest.version}; the /brand table reads this file`);

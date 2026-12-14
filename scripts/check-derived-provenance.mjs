#!/usr/bin/env node
/**
 * The guard for #964: the two derived JSON endpoints must carry a provenance block, and the block must be
 * true of the committed artefact.
 *
 * The block is `{ source, version, readDate }` on each payload:
 *
 *   - `source` is the artefact's repo-relative path;
 *   - `version` is the sha256 of that artefact's committed bytes, first 12 hex;
 *   - `readDate` is taken from the artefact's own date field.
 *
 * This check is static and offline — it compares the committed sidecar with the artefact bytes, which is
 * what makes a hand-edited or stale block red without a build. The **fetch** half is
 * `apps/console/tests/derived-endpoint-provenance.test.ts`: it calls each route handler, parses the JSON,
 * recomputes the hash from the artefact and fails on a missing, partial or mismatched block. Both run in
 * `ci-local`.
 *
 * It refuses the change when:
 *
 *   1. the sidecar is missing, unreadable, or not `paystage-derived-provenance/v1`;
 *   2. an endpoint in the contract has no block, or a block has an unexpected endpoint;
 *   3. a block's `source`, `version` or `readDate` does not re-derive from the artefact bytes / date field;
 *   4. a route does not import `endpointProvenance` and serve the block under the `provenance` key;
 *   5. the typed module stops selecting exactly `source`, `version` and `readDate` (no fourth field, no
 *      `readDateField` on the wire).
 *
 *   node scripts/check-derived-provenance.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * Negative proof: copy the tree, flip one byte in an artefact, and
 * `node scripts/gen-derived-provenance.mjs --check --root <copy>` exits 1 — the version can no longer
 * match. This script deliberately does not re-implement the hash; it and the generator share
 * `scripts/lib/derived-provenance.mjs`, so the assertion and the emission cannot drift apart.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ENDPOINTS,
  OUTPUT,
  ProvenanceError,
  SCHEMA,
  buildDerivedProvenance,
  renderDerivedProvenance,
} from "./lib/derived-provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = "apps/console/src/lib/derived-provenance.ts";
const problems = [];
const fail = (message) => problems.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const VERSION = /^[0-9a-f]{12}$/;
const SERVED_FIELDS = ["source", "version", "readDate"];

const sidecarRaw = read(join(ROOT, OUTPUT), "provenance sidecar");
let sidecar = null;
if (sidecarRaw) {
  try {
    sidecar = JSON.parse(sidecarRaw);
  } catch (error) {
    fail(`${OUTPUT} is not JSON: ${error.message}`);
  }
}

if (sidecar) {
  if (sidecar.schema !== SCHEMA) fail(`${OUTPUT}: schema is ${JSON.stringify(sidecar.schema)}, expected ${SCHEMA}`);
  const stored = sidecar.endpoints && typeof sidecar.endpoints === "object" ? sidecar.endpoints : {};
  const expectedPaths = ENDPOINTS.map((endpoint) => endpoint.path);
  for (const path of expectedPaths) if (!stored[path]) fail(`${OUTPUT}: no provenance block for ${path}`);
  for (const path of Object.keys(stored)) if (!expectedPaths.includes(path)) fail(`${OUTPUT}: unexpected endpoint ${path}`);

  let recomputed = null;
  try {
    recomputed = buildDerivedProvenance(ROOT);
  } catch (error) {
    if (error instanceof ProvenanceError) fail(`cannot re-derive provenance: ${error.message}`);
    else throw error;
  }

  for (const endpoint of ENDPOINTS) {
    const block = stored[endpoint.path];
    if (!block) continue;
    for (const field of SERVED_FIELDS) {
      if (typeof block[field] !== "string" || block[field].trim() === "") fail(`${endpoint.path}: provenance.${field} is missing`);
    }
    if (block.source !== endpoint.source) fail(`${endpoint.path}: provenance.source is ${block.source}, expected ${endpoint.source}`);
    if (typeof block.version === "string" && !VERSION.test(block.version)) fail(`${endpoint.path}: provenance.version is not 12 hex: ${block.version}`);
    if (!isDate(block.readDate)) fail(`${endpoint.path}: provenance.readDate is not a date: ${JSON.stringify(block.readDate)}`);
    if (block.readDateField !== endpoint.readDateField) {
      fail(`${endpoint.path}: readDateField is ${block.readDateField}, expected ${endpoint.readDateField}`);
    }
    const derived = recomputed?.endpoints?.[endpoint.path];
    if (derived) {
      for (const field of SERVED_FIELDS) {
        if (block[field] !== derived[field]) {
          fail(`${endpoint.path}: provenance.${field} ${block[field]} does not match the artefact (${derived[field]})`);
        }
      }
    }
  }

  /**
   * The committed bytes must be exactly what the generator would write. A hand edit that happens to keep the
   * three values would otherwise pass the per-field checks while changing what a build serves.
   */
  try {
    const expected = renderDerivedProvenance(ROOT);
    if (sidecarRaw !== expected) fail(`${OUTPUT} is not the bytes scripts/gen-derived-provenance.mjs writes`);
  } catch {
    /* the re-derivation failure above already names the unreadable artefact */
  }
}

const lib = read(join(ROOT, LIB), "typed provenance module");
if (lib) {
  if (!/import\s+GENERATED\s+from\s+"@\/lib\/derived-provenance\.generated\.json"/.test(lib)) {
    fail(`${LIB}: does not import the generated sidecar`);
  }
  if (lib.includes("...block")) fail(`${LIB}: spreads the block, which would put readDateField on the wire`);
  for (const field of SERVED_FIELDS) {
    if (!new RegExp(`\\b${field}:\\s*block\\.${field}`).test(lib)) fail(`${LIB}: does not select ${field} from the block`);
  }
}

const ROUTE_IMPORT = /import\s*\{[^}]*\bendpointProvenance\b[^}]*\}\s*from\s*"@\/lib\/derived-provenance"/s;
for (const endpoint of ENDPOINTS) {
  const route = read(join(ROOT, endpoint.route), `${endpoint.path} route`);
  if (!route) continue;
  if (!ROUTE_IMPORT.test(route)) fail(`${endpoint.route}: does not import endpointProvenance`);
  if (!route.includes(`"${endpoint.path}"`)) fail(`${endpoint.route}: does not ask for the block for ${endpoint.path}`);
  if (!/\bprovenance\b/.test(route)) fail(`${endpoint.route}: the payload has no provenance key`);
}

if (problems.length > 0) {
  console.error("derived-provenance: the block is missing, partial or untrue");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log("derived-provenance: both endpoints carry a block that re-derives from the committed artefact");
for (const endpoint of ENDPOINTS) {
  const block = sidecar.endpoints[endpoint.path];
  console.log(`  ${endpoint.path}`);
  console.log(`    source   ${block.source}`);
  console.log(`    version  ${block.version}`);
  console.log(`    readDate ${block.readDate}`);
}

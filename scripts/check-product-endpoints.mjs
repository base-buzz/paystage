#!/usr/bin/env node
/**
 * Guard for #1376 — a documented endpoint is labelled by what it answered, not by the product price line.
 *
 *   node scripts/check-product-endpoints.mjs
 *
 * Offline checks:
 *   1. every endpoint's stored class re-derives from its status and challenge count: 200 + no challenge
 *      is free, 402 is paid, 404 is missing, anything else is other;
 *   2. a free endpoint carries no price, and a 404 path is missing, never free;
 *   3. a product's paid-endpoint count excludes free, missing and other endpoints;
 *   4. the six 200 endpoints from R456 render as free and the six products' paid counts are pinned;
 *   5. the committed fixture covers free/paid/missing/other and the view renders all four labels.
 *
 * Exit 0 clean · 1 a problem · 2 a source is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  REQUIRED_FREE_ENDPOINTS,
  validateProductEndpoints,
} from "./lib/product-endpoints.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/data/product-endpoints.generated.json");
const FIXTURE = join(ROOT, "scripts/fixtures/product-endpoints/sample.json");
const VIEW = join(ROOT, "apps/console/src/components/board-site/ProductEndpointView.tsx");
const PAGE = join(ROOT, "apps/console/src/app/board-site/endpoints/page.tsx");
const LIB = join(ROOT, "apps/console/src/lib/product-endpoints.ts");

/** Exported for the negative test: it mutates one property and asserts the guard notices. */
export function evaluateProductEndpoints({
  snapshot,
  fixture,
  viewSource = "",
  pageSource = "",
  libSource = "",
}) {
  return validateProductEndpoints({ snapshot, fixture, viewSource, pageSource, libSource });
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`check-product-endpoints: cannot read ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function main() {
  const snapshot = readJson(SNAPSHOT, "the committed snapshot");
  const fixture = readJson(FIXTURE, "the endpoint fixture");
  const problems = evaluateProductEndpoints({
    snapshot,
    fixture,
    viewSource: readText(VIEW),
    pageSource: readText(PAGE),
    libSource: readText(LIB),
  });
  if (problems.length > 0) {
    console.error(`check-product-endpoints: FAIL (${problems.length})`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const s = snapshot.summary;
  console.log(
    `check-product-endpoints: ok — ${s.products} products / ${s.documentedEndpoints} documented endpoints ` +
      `(${s.paid} paid, ${s.free} free, ${s.missing} missing, ${s.other} other); ` +
      `${REQUIRED_FREE_ENDPOINTS.length} free endpoints pinned; a 404 path is missing, not free`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

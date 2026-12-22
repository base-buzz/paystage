#!/usr/bin/env node
/**
 * Write 402board's fleet seller snapshot (#1351) from the fleet's product docs and the dated census.
 *
 * The source row read `Kopachelli/x402-fleet-docs` at pushed_at 2026-12-15T00:44:06Z: 476 product
 * docs, 1,513 documented endpoint lines, 427 products at `specfleet.kopachelli.workers.dev/<name>`
 * (one gateway host) and 49 on their own host — 50 documented hosts. The 2026-12-15 host census
 * sees 364 `*.kopachelli.workers.dev` hosts and 1,644 endpoints. The two counts are different units.
 *
 *   node scripts/gen-fleet-sellers.mjs --products-dir <dir> --census <host-census.json>
 *   node scripts/gen-fleet-sellers.mjs --check
 *
 * Exit 0 written/in step · 1 invalid · 2 unreadable input.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FLEET_SCHEMA, deriveFleetSeller, validateFleetSellers } from "./lib/fleet-sellers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/data/fleet-sellers.generated.json");
const EXPANSION_PATH = join(ROOT, "apps/console/src/lib/fleet-endpoint-expansion.generated.json");
const METHOD_PATH = join(ROOT, "apps/console/src/app/board-site/method/page.tsx");

const META = {
  id: "kopachelli",
  label: "Kopachelli x402 fleet",
  payee: "0xceb6cf6bf564c9b924d8ee0734d9a2ae96b7915f",
  fleetSource: "Kopachelli/x402-fleet-docs",
  fleetUrl: "https://github.com/Kopachelli/x402-fleet-docs",
  fleetMeasuredOn: "2026-12-15",
  fleetPushedAt: "2026-12-15T00:44:06Z",
  description: "Public product documentation for 476 x402 pay-per-call API products and 1,513 documented endpoint lines for AI agents",
  gatewayHost: "specfleet.kopachelli.workers.dev",
  domainSuffix: "kopachelli.workers.dev",
  censusSource: "docs/state/host-census-2026-12-15.json",
  censusMeasuredOn: "2026-12-15",
  censusProbedAt: "2026-12-15T11:28:06.083Z",
};

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const CHECK = args.includes("--check");
const PRODUCTS_DIR = flag("--products-dir");
const CENSUS_PATH = flag("--census");

const fail = (code, message) => {
  console.error(`fleet-sellers: ${message}`);
  process.exit(code);
};

function readCommitted() {
  if (!existsSync(OUT)) fail(2, `missing ${OUT} — run node scripts/gen-fleet-sellers.mjs with the inputs`);
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(2, `committed fleet snapshot is unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readSiteSources() {
  const sources = {};
  for (const dir of [
    join(ROOT, "apps/console/src/app/board-site"),
    join(ROOT, "apps/console/src/components/board-site"),
  ]) {
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".tsx")) sources[full.replace(`${ROOT}/`, "")] = readFileSync(full, "utf8");
      }
    };
    if (existsSync(dir)) walk(dir);
  }
  return sources;
}

function validateCommitted(snapshot) {
  const pagePath = join(ROOT, "apps/console/src/app/board-site/seller/[address]/page.tsx");
  const componentPath = join(ROOT, "apps/console/src/components/board-site/FleetSellerCard.tsx");
  const libPath = join(ROOT, "apps/console/src/lib/fleet-sellers.ts");
  let expansion = null;
  try {
    expansion = existsSync(EXPANSION_PATH) ? JSON.parse(readFileSync(EXPANSION_PATH, "utf8")) : null;
  } catch {
    expansion = null;
  }
  return validateFleetSellers({
    snapshot,
    pageSource: existsSync(pagePath) ? readFileSync(pagePath, "utf8") : "",
    componentSource: existsSync(componentPath) ? readFileSync(componentPath, "utf8") : "",
    libSource: existsSync(libPath) ? readFileSync(libPath, "utf8") : "",
    methodSource: existsSync(METHOD_PATH) ? readFileSync(METHOD_PATH, "utf8") : "",
    expansion,
    siteSources: readSiteSources(),
  });
}

function main() {
  if (CHECK) {
    const snapshot = readCommitted();
    const problems = validateCommitted(snapshot);
    if (problems.length > 0) {
      console.error(`fleet-sellers: ${problems.length} problem(s) in the committed snapshot`);
      for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
      process.exit(1);
    }
    const fleet = snapshot.fleets[0];
    console.log(
      `fleet-sellers: in step — ${fleet.fleetClaim.products} products / ${fleet.fleetClaim.endpoints} documented endpoint lines on ${fleet.fleetClaim.documentedHosts} documented hosts ` +
        `(fleet list ${fleet.fleetClaim.measuredOn}) vs ${fleet.census.hosts} hosts / ${fleet.census.endpoints} endpoints (census ${fleet.census.measuredOn}); ` +
        `${fleet.census.productsWithoutDedicatedHost} products have no dedicated host`,
    );
    process.exit(0);
  }

  if (!PRODUCTS_DIR || !CENSUS_PATH) {
    fail(2, "pass --products-dir <docs/products> --census <host-census.json>, or --check");
  }
  let files;
  try {
    files = readdirSync(PRODUCTS_DIR).filter((name) => name.endsWith(".md")).sort();
  } catch (error) {
    fail(2, `cannot read ${PRODUCTS_DIR} — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (files.length === 0) fail(2, `${PRODUCTS_DIR} holds no .md product docs`);
  const productDocs = files.map((file) => {
    try {
      return { file, text: readFileSync(join(PRODUCTS_DIR, file), "utf8") };
    } catch (error) {
      fail(2, `cannot read ${file} — ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  let censusDoc;
  try {
    censusDoc = JSON.parse(readFileSync(CENSUS_PATH, "utf8"));
  } catch (error) {
    fail(2, `cannot read census ${CENSUS_PATH} — ${error instanceof Error ? error.message : String(error)}`);
  }
  const censusAll = Array.isArray(censusDoc) ? censusDoc : (censusDoc.hosts ?? censusDoc.rows ?? []);
  const censusHostRows = censusAll
    .filter((row) => typeof row?.host === "string" && row.host.endsWith(`.${META.domainSuffix}`))
    .map((row) => ({ host: row.host, endpoints: Number(row.endpoints) }));

  const snapshot = deriveFleetSeller({
    productDocs,
    censusHostRows,
    meta: { ...META, censusHosts: new Set(censusHostRows.map((row) => row.host.toLowerCase())) },
  });
  if (snapshot.schema !== FLEET_SCHEMA) fail(2, "derived snapshot has the wrong schema");
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  writeFileSync(OUT, text);

  const problems = validateCommitted(snapshot);
  if (problems.length > 0) {
    console.error(`fleet-sellers: derived snapshot failed validation (${problems.length})`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`fleet-sellers: wrote ${basename(OUT)} from ${basename(PRODUCTS_DIR)} (${productDocs.length} docs) and ${basename(CENSUS_PATH)} (${censusHostRows.length} hosts)`);
}

main();

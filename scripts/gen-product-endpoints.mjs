#!/usr/bin/env node
/**
 * Write 402board's product/endpoint snapshot (#1376) from the dated catalog-products endpoint probes.
 *
 * The probes are R438's gateway-only 115 products and R444's remaining 361 = 476 products, 1,513
 * documented endpoints. Each endpoint record already carries the HTTP status and the 402 accepts
 * list; this generator only classifies that answer (see `scripts/lib/product-endpoints.mjs`) and
 * joins the fleet snapshot for the product's host/path and category.
 *
 *   node scripts/gen-product-endpoints.mjs \
 *     --probe <catalog-products-probe-2026-12-16.json> \
 *     --dual-probe <catalog-products-dual-probe-2026-12-16.json> \
 *     [--fleet apps/console/data/fleet-sellers.generated.json] \
 *     [--out apps/console/data/product-endpoints.generated.json]
 *   node scripts/gen-product-endpoints.mjs --check
 *
 * Exit 0 written/in step · 1 invalid · 2 unreadable input.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  deriveProductEndpoints,
  validateProductEndpoints,
} from "./lib/product-endpoints.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/data/product-endpoints.generated.json");
const FLEET = join(ROOT, "apps/console/data/fleet-sellers.generated.json");
const FIXTURE = join(ROOT, "scripts/fixtures/product-endpoints/sample.json");
const VIEW = join(ROOT, "apps/console/src/components/board-site/ProductEndpointView.tsx");
const PAGE = join(ROOT, "apps/console/src/app/board-site/endpoints/page.tsx");
const LIB = join(ROOT, "apps/console/src/lib/product-endpoints.ts");

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const CHECK = args.includes("--check");

const fail = (code, message) => {
  console.error(`product-endpoints: ${message}`);
  process.exit(code);
};

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `cannot read ${label} (${path}) — ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function validateCommitted(snapshot) {
  return validateProductEndpoints({
    snapshot,
    fixture: readJson(FIXTURE, "fixture"),
    viewSource: readText(VIEW),
    pageSource: readText(PAGE),
    libSource: readText(LIB),
  });
}

function main() {
  if (CHECK) {
    if (!existsSync(OUT)) fail(2, `missing ${OUT} — run node scripts/gen-product-endpoints.mjs with the probe artifacts`);
    const snapshot = readJson(OUT, "committed snapshot");
    const problems = validateCommitted(snapshot);
    if (problems.length > 0) {
      console.error(`product-endpoints: ${problems.length} problem(s) in the committed snapshot`);
      for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
      process.exit(1);
    }
    const s = snapshot.summary;
    console.log(
      `product-endpoints: in step — ${s.products} products / ${s.documentedEndpoints} documented endpoints: ` +
        `${s.paid} paid, ${s.free} free, ${s.missing} missing, ${s.other} other (${snapshot.measuredOn})`,
    );
    process.exit(0);
  }

  const probePath = flag("--probe");
  const dualProbePath = flag("--dual-probe");
  if (!probePath || !dualProbePath) {
    fail(2, "pass --probe <gateway-only probe json> --dual-probe <remaining-products probe json>, or --check");
  }
  const fleetPath = flag("--fleet") ? resolve(flag("--fleet")) : FLEET;
  const outPath = flag("--out") ? resolve(flag("--out")) : OUT;

  const probe = readJson(probePath, "gateway-only probe");
  const dual = readJson(dualProbePath, "dual probe");
  const fleetDoc = readJson(fleetPath, "fleet snapshot");
  const fleet = fleetDoc?.fleets?.[0];
  if (!fleet) fail(2, "fleet snapshot has no fleets[0]");

  const fromSingle = Array.isArray(probe.products) ? probe.products : [];
  const fromDual = Array.isArray(dual.results) ? dual.results : [];
  const probeProducts = [...fromSingle, ...fromDual];
  if (probeProducts.length === 0) fail(2, "the probe artifacts carry no product results");

  const instants = [probe.at, dual.at].filter((value) => typeof value === "string");
  const probedAt = instants.sort().at(-1);
  if (!probedAt) fail(2, "the probe artifacts carry no `at` instant");

  let snapshot;
  try {
    snapshot = deriveProductEndpoints({
      fleetProducts: fleet.products,
      probeProducts,
      meta: {
        measuredOn: probedAt.slice(0, 10),
        probedAt,
        fleetSnapshot: "apps/console/data/fleet-sellers.generated.json",
        probeArtifacts: [
          `docs/state/${basename(probePath)}`,
          `docs/state/${basename(dualProbePath)}`,
        ],
        catalogCommit: typeof dual.catalogCommit === "string" ? dual.catalogCommit : null,
        gatewayHost: fleet.fleetClaim?.gatewayHost ?? "specfleet.kopachelli.workers.dev",
      },
    });
  } catch (error) {
    fail(1, error instanceof Error ? error.message : String(error));
  }

  const json = `${JSON.stringify(snapshot, null, 2)}\n`;
  writeFileSync(outPath, json);

  const problems = validateCommitted(snapshot);
  if (problems.length > 0) {
    console.error(`product-endpoints: derived snapshot failed validation (${problems.length})`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const s = snapshot.summary;
  console.log(
    `product-endpoints: wrote ${basename(outPath)} — ${s.products} products / ${s.documentedEndpoints} documented endpoints: ` +
      `${s.paid} paid, ${s.free} free, ${s.missing} missing, ${s.other} other (${snapshot.measuredOn})`,
  );
}

main();

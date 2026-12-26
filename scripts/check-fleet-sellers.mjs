#!/usr/bin/env node
/**
 * Guard for #1351 — a seller's product count and host count are two units and two dated lists.
 *
 *   node scripts/check-fleet-sellers.mjs
 *
 * Offline checks:
 *   1. the committed fleet snapshot re-derives: products, endpoint lines, documented hosts, gateway
 *      products, own-host products, census hosts, product-named hosts, dedicated hosts, products
 *      with no dedicated host and shared-host endpoint mismatches;
 *   2. a gateway product is a path on the gateway host, never a host of its own; a product with no
 *      dedicated host is stored as such and is not added to the host count;
 *   3. both the fleet's own list and the census carry dates, and the seller page/card renders them;
 *   4. the fleet's 1,513 endpoints are labelled documented endpoint lines and the 2,144 concrete
 *      paths are printed beside them with their 2026-12-18 date and the 457-model input;
 *   5. a parameterised template such as /v1/session/{sid} stays one endpoint line and is not
 *      expanded; the check fails if the expansion is undated or uses a stale model count;
 *   6. no 402board page mentions APIs/APIs and hosts together without saying they are different units,
 *      and no page says "2,144 endpoints" or "1,513 addressable paths".
 *
 * Exit 0 clean · 1 a problem · 2 a source is unreadable.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateFleetSellers } from "./lib/fleet-sellers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/data/fleet-sellers.generated.json");
const PAGE = join(ROOT, "apps/console/src/app/board-site/seller/[address]/page.tsx");
const COMPONENT = join(ROOT, "apps/console/src/components/board-site/FleetSellerCard.tsx");
const LIB = join(ROOT, "apps/console/src/lib/fleet-sellers.ts");
const METHOD = join(ROOT, "apps/console/src/app/board-site/method/page.tsx");
const EXPANSION = join(ROOT, "apps/console/src/lib/fleet-endpoint-expansion.generated.json");

function readSiteSources(root = ROOT) {
  const sources = {};
  for (const dir of [join(root, "apps/console/src/app/board-site"), join(root, "apps/console/src/components/board-site")]) {
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".tsx")) sources[full.replace(`${root}/`, "")] = readFileSync(full, "utf8");
      }
    };
    if (existsSync(dir)) walk(dir);
  }
  return sources;
}

export function evaluateFleetSellers({
  snapshot,
  pageSource = "",
  componentSource = "",
  libSource = "",
  methodSource = "",
  expansion = undefined,
  siteSources = {},
}) {
  return validateFleetSellers({
    snapshot,
    pageSource,
    componentSource,
    libSource,
    methodSource,
    expansion,
    siteSources,
  });
}

function main() {
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  } catch (error) {
    console.error(`check-fleet-sellers: cannot read the committed snapshot — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  let expansion;
  try {
    expansion = JSON.parse(readFileSync(EXPANSION, "utf8"));
  } catch (error) {
    console.error(`check-fleet-sellers: cannot read the fleet endpoint expansion — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const pageSource = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";
  const componentSource = existsSync(COMPONENT) ? readFileSync(COMPONENT, "utf8") : "";
  const libSource = existsSync(LIB) ? readFileSync(LIB, "utf8") : "";
  const methodSource = existsSync(METHOD) ? readFileSync(METHOD, "utf8") : "";
  const siteSources = readSiteSources();
  const problems = evaluateFleetSellers({ snapshot, pageSource, componentSource, libSource, methodSource, expansion, siteSources });
  if (problems.length > 0) {
    console.error(`check-fleet-sellers: FAIL (${problems.length})`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const fleet = snapshot.fleets[0];
  const fmt = (value) => value.toLocaleString("en-US");
  console.log(
    `check-fleet-sellers: ok — ${fmt(fleet.fleetClaim.products)} products / ${fmt(fleet.fleetClaim.endpoints)} documented endpoint lines on ` +
      `${fmt(fleet.fleetClaim.documentedHosts)} documented hosts (fleet list ${fleet.fleetClaim.measuredOn}); ` +
      `${fmt(expansion.expansion.concretePaths)} concrete paths at ${expansion.measuredOn} (${expansion.modelCounts.llmmodels}-model input); and ` +
      `${fmt(fleet.census.hosts)} hosts / ${fmt(fleet.census.endpoints)} endpoints (census ${fleet.census.measuredOn}); ` +
      `${fmt(fleet.census.productsWithoutDedicatedHost)} products have no dedicated host; ` +
      `${fmt(fleet.census.gatewayProductsWithDedicatedHost)} gateway products also have one; ` +
      `${fmt(fleet.census.sharedHostEndpointMismatches)} shared hosts disagree on endpoints; two units, two dates; ` +
      `and ${fmt(expansion.modelProbe.routes)} per-model routes probed ${expansion.modelProbe.probedAt}: ` +
      `${fmt(expansion.modelProbe.answer402)} answer 402, ${fmt(expansion.modelProbe.amountMatchesList)} amounts match the list, ` +
      `${fmt(expansion.modelProbe.amountDiffersFromList)} differ (the board shows the 402 amount), ` +
      `${fmt(expansion.modelProbe.descriptionNamesAnotherModel)} name another model and are marked`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

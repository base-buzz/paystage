#!/usr/bin/env node
/**
 * Build the provider-resource record and its price distribution (#774).
 *
 * Reads the committed source (`apps/console/src/lib/provider-endpoints.source.json`), the observatory's
 * per-provider endpoint detail, and derives `provider-resources.generated.json`. Every published number —
 * the priced-seller denominator, the median, p90, the under-a-cent share — is computed from the quoted
 * endpoints in that source; nothing is typed here and nothing is read from `/work/ops`.
 *
 *   node scripts/gen-provider-resources.mjs          # write
 *   node scripts/gen-provider-resources.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 out of step or source invalid · 2 source unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProviderResources } from "./lib/provider-resources.mjs";
import { UnprovenSnapshotError, readProvenSnapshot } from "./lib/snapshot-proof.mjs";
import { renderProvenArtefact, writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "apps/console/src/lib/provider-endpoints.source.json");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(SOURCE)) fail(2, `provider-resources: no source at ${SOURCE} — run scripts/fetch-observatory-endpoints.mjs`);
if (!existsSync(LISTINGS)) fail(2, `provider-resources: no listings snapshot at ${LISTINGS}`);

const listings = (() => {
  try {
    return JSON.parse(readFileSync(LISTINGS, "utf8")).listings ?? [];
  } catch (error) {
    fail(2, `provider-resources: unreadable listings — ${error instanceof Error ? error.message : String(error)}`);
  }
})();
let source;
try {
  /** #742: the source must prove the detail walk closed before any published price is derived from it. */
  source = readProvenSnapshot(SOURCE);
} catch (error) {
  if (error instanceof UnprovenSnapshotError) fail(2, `provider-resources: refusing unproven source — ${error.message}`);
  fail(2, `provider-resources: unreadable source — ${error instanceof Error ? error.message : String(error)}`);
}

const derived = deriveProviderResources(source, listings);
if (derived.population.withPricedPath === 0) {
  fail(1, "provider-resources: the source yields no priced provider — refusing to write a record with no path");
}

/**
 * #745: the record carries the source snapshot's own proof beside its fields. The counts describe the
 * detail walk the prices came from — not the smaller set of providers that yielded a priced path.
 */
const proof = { at: source.at, sourceTotal: source.sourceTotal, fetched: source.fetched, label: "provider-resources" };
const text = renderProvenArtefact({ payload: derived, ...proof });

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `provider-resources: ${OUT} is missing — run node scripts/gen-provider-resources.mjs`);
  const committed = readFileSync(OUT, "utf8");
  if (committed !== text) {
    fail(1, "provider-resources: the committed record is out of step with its source — run node scripts/gen-provider-resources.mjs");
  }
  console.log(
    `provider-resources: in step — ${derived.population.withPricedPath} providers with a priced path, median $${derived.distribution.p50Usd}, p90 $${derived.distribution.p90Usd}`,
  );
} else {
  writeProvenArtefact({ path: OUT, payload: derived, ...proof });
  console.log(
    `provider-resources: wrote ${OUT} — ${derived.population.withPricedPath} providers, ${derived.population.unresolved} unresolved, median $${derived.distribution.p50Usd}, p90 $${derived.distribution.p90Usd}`,
  );
}

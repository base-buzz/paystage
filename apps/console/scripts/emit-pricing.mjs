#!/usr/bin/env node
/**
 * Emit the price page's figures from the committed sources (#958).
 *
 *   node apps/console/scripts/emit-pricing.mjs          # writes src/lib/pricing.generated.json
 *   node apps/console/scripts/emit-pricing.mjs --check  # exit 1 when the committed copy is stale
 *
 * The page imports the emitted JSON and renders nothing that was typed into JSX: the three
 * cheapest endpoints, their per-call price and the demo pass's cap all come from here. The
 * derivation lives in `scripts/lib/pricing-sources.mjs` so the test re-runs the same reading of
 * `apps/hosted/src/routes/openapi.ts` and the demo `.pkpass` rather than trusting this file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { derivePricing } from "../../../scripts/lib/pricing-sources.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT = join(ROOT, "src/lib/pricing.generated.json");
const CHECK = process.argv.includes("--check");

let payload;
try {
  payload = `${JSON.stringify(derivePricing({ root: resolve(HERE, "../../..") }), null, 2)}\n`;
} catch (error) {
  console.error(`pricing: derivation failed — ${error instanceof Error ? error.message : String(error)}`);
  console.error("pricing: refusing to emit a partial table; the page would show a figure with no source");
  process.exit(2);
}

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`pricing: ${OUT} is missing — the page would not compile`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") !== payload) {
    console.error(`pricing: ${OUT} does not match the committed sources — re-run this script`);
    process.exit(1);
  }
  console.log("pricing: src/lib/pricing.generated.json matches openapi.ts and the demo pass");
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, payload);
console.log(`pricing: wrote src/lib/pricing.generated.json — ${JSON.parse(payload).pricedEndpointCount} paid endpoints`);

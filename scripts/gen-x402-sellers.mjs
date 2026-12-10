#!/usr/bin/env node
/**
 * Generate the machine-readable seller list behind `/.well-known/x402` (#956).
 *
 * This writes `apps/hosted/src/generated/x402-sellers.generated.json` from two committed artefacts —
 * never from a hand-typed table:
 *
 *   apps/console/src/lib/provider-resources.generated.json   name, host, quoted price, networks
 *   apps/console/src/lib/market-chain-split-addresses.json   chain, asset, payTo
 *   apps/console/src/lib/market-observatory.generated.json   the $5.01 per-transfer ceiling
 *
 * The route imports the generated file; `scripts/check-x402-sellers.mjs` re-derives it and fails on
 * drift. A seller absent from either input is excluded by name, never rendered with a guessed field.
 *
 *   node scripts/gen-x402-sellers.mjs          # write
 *   node scripts/gen-x402-sellers.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 out of step · 2 an input is unreadable or missing a field.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAP_FILE,
  PAY_PAIRS_FILE,
  PRICES_FILE,
  deriveX402Sellers,
} from "./lib/x402-sellers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/hosted/src/generated/x402-sellers.generated.json");
const CHECK = process.argv.includes("--check");

function readJson(relative) {
  const path = join(ROOT, relative);
  if (!existsSync(path)) {
    console.error(`x402-sellers: no committed artefact at ${relative}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`x402-sellers: unreadable ${relative} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

let document;
try {
  document = deriveX402Sellers({
    prices: readJson(PRICES_FILE),
    payPairs: readJson(PAY_PAIRS_FILE),
    observatory: readJson(CAP_FILE),
  });
} catch (error) {
  console.error(`x402-sellers: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

if (document.sellers.length === 0) {
  console.error("x402-sellers: the derivation produced no seller — refusing to write an empty discovery list");
  process.exit(1);
}

const serialised = `${JSON.stringify(document, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`x402-sellers: no generated document at ${OUT} — run node scripts/gen-x402-sellers.mjs`);
    process.exit(1);
  }
  const committed = readFileSync(OUT, "utf8");
  if (committed !== serialised) {
    console.error("x402-sellers: the generated seller list drifted from its source artefacts — regenerate it");
    console.error("  node scripts/gen-x402-sellers.mjs");
    process.exit(1);
  }
  console.log(
    `x402-sellers: ${document.sellers.length} seller(s) in step with ${PRICES_FILE} and ${PAY_PAIRS_FILE} (captured ${document.generatedAt})`,
  );
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, serialised);
console.log(
  `x402-sellers: wrote ${document.sellers.length} seller(s) to apps/hosted/src/generated/x402-sellers.generated.json (captured ${document.generatedAt})`,
);

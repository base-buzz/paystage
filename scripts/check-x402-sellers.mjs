#!/usr/bin/env node
/**
 * `/.well-known/x402` carries a seller list an agent can act on (#956).
 *
 * Four failures are red here, and each is a thing the document would otherwise look fine while being
 * useless:
 *
 *  - the seller list is empty;
 *  - a seller has no price, chain or asset;
 *  - `count` disagrees with the array it summarises;
 *  - the document has no artefact date.
 *
 * The check also re-derives the list from the committed artefacts and fails if the generated document
 * has drifted from them — a hand edit that produced a plausible entry is still drift.
 *
 *   node scripts/check-x402-sellers.mjs                 # drift + document contract
 *   node scripts/check-x402-sellers.mjs --file <path>   # validate a copy, skip the drift comparison
 *
 * Exit 0 the document is valid and in step · 1 a failure above · 2 cannot read an input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAP_FILE,
  PAY_PAIRS_FILE,
  PRICES_FILE,
  deriveX402Sellers,
  validateX402Sellers,
} from "./lib/x402-sellers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/hosted/src/generated/x402-sellers.generated.json");
const fileFlag = process.argv.indexOf("--file");
const target = fileFlag >= 0 ? process.argv[fileFlag + 1] : OUT;
const validateOnly = fileFlag >= 0;

const readJson = (path, label) => {
  if (!existsSync(path)) {
    console.error(`x402-sellers: no file at ${label}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`x402-sellers: unreadable ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
};

const document = readJson(isAbsolute(target) ? target : join(ROOT, target), target);
const problems = validateX402Sellers(document);

if (!validateOnly) {
  const expected = (() => {
    try {
      return deriveX402Sellers({
        prices: readJson(join(ROOT, PRICES_FILE), PRICES_FILE),
        payPairs: readJson(join(ROOT, PAY_PAIRS_FILE), PAY_PAIRS_FILE),
        observatory: readJson(join(ROOT, CAP_FILE), CAP_FILE),
      });
    } catch (error) {
      console.error(`x402-sellers: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
  })();
  if (JSON.stringify(document) !== JSON.stringify(expected)) {
    problems.push(
      "the document has drifted from the committed artefacts — run node scripts/gen-x402-sellers.mjs",
    );
  }
}

if (problems.length > 0) {
  console.error("x402-sellers: the discovery document is not usable as a seller list:");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(
  `x402-sellers: ${document.count} seller(s), each with price/chain/asset/cap, dated ${document.generatedAt}` +
    (validateOnly ? " (copy validated, drift comparison skipped)" : " and in step with the committed artefacts"),
);
process.exit(0);

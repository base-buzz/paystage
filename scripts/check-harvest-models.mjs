#!/usr/bin/env node
/**
 * #684's guard: the committed seller classification must stay a classification of evidence.
 *
 * Offline only. It re-runs the generator's `check()` and asserts the two rules that make a label
 * mean anything: an error page is never evidence, and a label without a URL is not a label.
 *
 * Exit 0 valid · 1 invalid.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, llmsExcerpt, usableEvidence } from "../bin/harvest-models.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/harvest-models-2026-12-03.json");
const failures = [];

// A 404 is not a product description, even when a URL was fetched.
if (usableEvidence({ url: "https://example.test/", excerpt: "404 Page not found Error: Page not found" })) failures.push("error page accepted as evidence");
// No URL means no label, at the evidence layer.
if (usableEvidence({ url: "", excerpt: "A long and plausible description of a product that sells data over x402." })) failures.push("evidence without URL accepted");
// A payment boilerplate alone is not a product description.
if (usableEvidence({ url: "https://example.test/llms.txt", excerpt: "Payment required. Call the route without a payment header." })) failures.push("boilerplate accepted as evidence");
// The endpoint section survives the excerpt, so the classifier sees what is sold.
const excerpt = llmsExcerpt("# Example > Paid via x402.\n\n## How to pay\n1. Sign.\n\n## Endpoints\n### POST /v1/weather\nReturns a forecast.");
if (!/Returns a forecast/.test(excerpt)) failures.push("llms endpoint section dropped from excerpt");
if (!/x402|forecast/i.test(excerpt)) failures.push("llms excerpt lost the product");

// The classification is a private artefact since the moat commit; a public tree without it has nothing to check.
if (!existsSync(OUT)) {
  console.log(`check-harvest-models: ${OUT.replace(ROOT + "/", "")} is not in the public tree — nothing to check`);
  process.exit(0);
}

const payload = JSON.parse(readFileSync(OUT, "utf8"));
failures.push(...check(payload));

if (failures.length) {
  console.error(`check-harvest-models: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 20)) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`check-harvest-models: ${payload.sellers.length} sellers, ${payload.summary.uncertain} uncertain, valid`);

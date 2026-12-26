#!/usr/bin/env node
/**
 * Generate the 402board manifest-pricing view from the committed capture (#1533, R508).
 *
 *   node scripts/gen-manifest-pricing.mjs            # read data/manifest-pricing/<date>.json, write the view
 *   node scripts/gen-manifest-pricing.mjs --check    # offline: fail when the committed view disagrees with the capture
 *
 * The reader lives in scripts/lib/manifest-pricing.mjs; this script only reads, derives and writes.
 * Exit 0 written/in step · 1 drift · 2 an input is unreadable.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifestPricing } from "./lib/manifest-pricing.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(ROOT, "data/manifest-pricing");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const CHECK = args.includes("--check");

function newestCapture() {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}

const CAPTURE = resolve(flag("--capture") ?? newestCapture() ?? join(dir, "2026-12-25.json"));
const OUT = resolve(flag("--out") ?? join(ROOT, "apps/console/src/lib/manifest-pricing.generated.json"));

const fail = (code, message) => {
  console.error(`manifest-pricing: ${message}`);
  process.exit(code);
};

if (!existsSync(CAPTURE)) fail(2, `no manifest-pricing capture at ${CAPTURE}`);
let capture;
try {
  capture = JSON.parse(readFileSync(CAPTURE, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${CAPTURE}: ${error instanceof Error ? error.message : String(error)}`);
}
let view;
try {
  view = buildManifestPricing(capture);
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `${OUT} is missing — run node scripts/gen-manifest-pricing.mjs`);
  let committed;
  try {
    committed = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(1, `cannot parse ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (JSON.stringify(committed) !== JSON.stringify(view)) {
    fail(1, `${OUT} disagrees with ${CAPTURE} — run node scripts/gen-manifest-pricing.mjs`);
  }
  console.log(`manifest-pricing: in step with ${CAPTURE} — ${view.summary.cohortLine}`);
  process.exit(0);
}

writeFileSync(OUT, `${JSON.stringify(view, null, 1)}\n`);
console.log(`manifest-pricing: wrote ${OUT} — ${view.summary.cohortLine}`);

#!/usr/bin/env node
/**
 * Generate the 402board manifest-price view from the committed capture (#1532 / R507).
 *
 *   node scripts/gen-host-manifest-price.mjs            # read the newest data/host-liveness/manifest-price-<date>.json and write the view
 *   node scripts/gen-host-manifest-price.mjs --check    # offline: fail when the committed view disagrees with the capture
 *
 * The read lives in scripts/lib/host-manifest-price.mjs; this script only re-derives the summary and the
 * agreement sentence from the capture's rows, so the page never retypes a count, and writes
 * apps/console/src/lib/host-manifest-price.generated.json.
 * Exit 0 written/in step · 1 drift · 2 an input is unreadable.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agreementSentence, summarizeManifestPrice } from "./lib/host-manifest-price.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const CHECK = args.includes("--check");

function newestCapture() {
  const dir = join(ROOT, "data/host-liveness");
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((name) => /^manifest-price-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}

const CAPTURE = resolve(flag("--capture") ?? newestCapture() ?? join(ROOT, "data/host-liveness/manifest-price-2026-12-25.json"));
const OUT = resolve(flag("--out") ?? join(ROOT, "apps/console/src/lib/host-manifest-price.generated.json"));

const fail = (code, message) => {
  console.error(`host-manifest-price: ${message}`);
  process.exit(code);
};

if (!existsSync(CAPTURE)) fail(2, `no manifest-price capture at ${CAPTURE}`);
let capture;
try {
  capture = JSON.parse(readFileSync(CAPTURE, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${CAPTURE}: ${error instanceof Error ? error.message : String(error)}`);
}
if (capture.schema !== "manifest-price-capture/1") fail(2, `${CAPTURE} is not a manifest-price-capture/1`);
if (!Array.isArray(capture.hosts)) fail(2, `${CAPTURE} has no hosts[]`);

/** The view: the capture with its summary and agreement sentence re-derived (never trusted from the file). */
const view = {
  ...capture,
  summary: summarizeManifestPrice(capture.hosts),
  agreementLine: agreementSentence(capture),
};

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `${OUT} is missing — run node scripts/gen-host-manifest-price.mjs`);
  let committed;
  try {
    committed = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(1, `cannot parse ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (JSON.stringify(committed) !== JSON.stringify(view)) {
    fail(1, `${OUT} disagrees with ${CAPTURE} — run node scripts/gen-host-manifest-price.mjs`);
  }
  const s = view.summary;
  console.log(
    `host-manifest-price: in step — ${s.agree} of ${s.measured} measured resources agree across ${s.hosts} hosts, ` +
      `${s.unmeasured} unmeasured, ${s.eitherMethodResources} GET-or-POST; ${view.agreementLine}`,
  );
  process.exit(0);
}

writeFileSync(OUT, `${JSON.stringify(view, null, 2)}\n`);
const s = view.summary;
console.log(
  `host-manifest-price: wrote ${OUT} — ${s.agree} of ${s.measured} measured resources agree across ${s.hosts} hosts, ` +
    `${s.unmeasured} unmeasured, ${s.eitherMethodResources} GET-or-POST`,
);

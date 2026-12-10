#!/usr/bin/env node
/**
 * Generate the #942 payee view from the committed supply capture.
 *
 *   node scripts/gen-payee-view.mjs            # write apps/console/src/lib/payee-view.generated.json
 *   node scripts/gen-payee-view.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * The input is the committed 2026-12-05 catalogue capture (`scripts/fixtures/supply/2026-12-05.json.gz`),
 * the same bytes the census check reads. The output is the page's only source of figures: the page
 * types none of them, and `apps/console/tests/payee-view.test.ts` re-derives the concentration from the
 * capture independently of this generator.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { derivePayeeView, summarisePayeeView } from "./lib/payee-view.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURE_RELATIVE = "scripts/fixtures/supply/2026-12-05.json.gz";
const CAPTURE_FILE = join(ROOT, CAPTURE_RELATIVE);
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/payee-view.generated.json");

function build() {
  const bytes = readFileSync(CAPTURE_FILE);
  const snapshot = JSON.parse(gunzipSync(bytes).toString("utf8"));
  const record = derivePayeeView(snapshot, {
    captureFile: CAPTURE_RELATIVE,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

const check = process.argv.includes("--check");
const { record, text } = build();

if (check) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-payee-view: the artefact is missing — run `node scripts/gen-payee-view.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-payee-view: the committed artefact does not re-derive from the supply capture");
    console.error("gen-payee-view: re-run `node scripts/gen-payee-view.mjs` and review the diff");
    process.exit(1);
  }
  console.log(`gen-payee-view: ok — ${summarisePayeeView(record)}`);
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
console.log(`gen-payee-view: wrote ${summarisePayeeView(record)}`);

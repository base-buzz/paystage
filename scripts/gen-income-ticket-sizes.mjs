#!/usr/bin/env node
/**
 * Generate the transfer-size histogram of the income (#1800).
 *
 *   node scripts/gen-income-ticket-sizes.mjs            # write the artefact
 *   node scripts/gen-income-ticket-sizes.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Reads the raw Base USDC Transfer amounts in `data/income-ticket-sizes/base-usdc-2026-12-20.json`
 * (eth_getLogs, topics[2] = payee, 7 days to 2026-12-20T23:16:12Z) and the dated R729 research copy,
 * and derives every number the board prints: the size bands, their counts and value, the share of
 * value at or under the advertised price (x402-scale) and the share in the $5–$500 ticket band.
 *
 * Offline and deterministic: no RPC read, no clock. The CI check re-derives the committed bytes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildTicketSizes, TICKET_RAW_SCHEMA, TICKET_SIZES_SCHEMA } from "./lib/income-ticket-sizes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RAW_FILE = join(ROOT, "data/income-ticket-sizes/base-usdc-2026-12-20.json");
const RESEARCH_FILE = join(ROOT, "data/income-ticket-sizes/r729-2026-12-21.json");
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/income-ticket-sizes.generated.json");

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const raw = JSON.parse(readFileSync(RAW_FILE, "utf8"));
const research = JSON.parse(readFileSync(RESEARCH_FILE, "utf8"));
if (raw.schema !== TICKET_RAW_SCHEMA) throw new Error(`gen-income-ticket-sizes: unexpected raw schema ${String(raw.schema)}`);

const record = buildTicketSizes(raw, research);
record.sources = {
  raw: { file: "data/income-ticket-sizes/base-usdc-2026-12-20.json", sha256: sha256(RAW_FILE) },
  research: { file: "data/income-ticket-sizes/r729-2026-12-21.json", sha256: sha256(RESEARCH_FILE) },
};
if (record.schema !== TICKET_SIZES_SCHEMA) throw new Error("gen-income-ticket-sizes: wrong schema");
const text = `${JSON.stringify(record, null, 1)}\n`;

if (process.argv.includes("--check")) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-income-ticket-sizes: the artefact is missing — run `node scripts/gen-income-ticket-sizes.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-income-ticket-sizes: the committed artefact does not re-derive from the raw scan and the R729 copy");
    console.error("gen-income-ticket-sizes: re-run `node scripts/gen-income-ticket-sizes.mjs` and review the diff");
    process.exit(1);
  }
  console.log(`gen-income-ticket-sizes: ok — ${record.payees.map((p) => `${p.label} ${p.transfers} transfers`).join(", ")}`);
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
console.log(`gen-income-ticket-sizes: wrote ${record.payees.length} payee(s) to ${OUTPUT_FILE.replace(`${ROOT}/`, "")}`);

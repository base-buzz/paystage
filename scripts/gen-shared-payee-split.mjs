#!/usr/bin/env node
/**
 * #1831 / R773: publish the shared-payee split — each observatory shared provider's credited
 * income beside the payee set it is attributed to and the host's own Base challenge payee inflow.
 *
 * Inputs (all dated, never the clock):
 *   --providers <json>  observatory provider list (array, or { providers: [...] })
 *   --sweep <json>      2026-12-20 host sweep (`rows` with accepts[].payTo)
 *   --reports <jsonl>   captured provider reports (`payoutAddresses`), one host per line
 *   --inflow <json>     Base USDC Transfer inflow table with its verified block window
 *
 *   node scripts/gen-shared-payee-split.mjs --providers … --sweep … --reports … --inflow …
 *   node scripts/gen-shared-payee-split.mjs --check
 *
 * Exit 0 written / in step · 1 refused · 2 input unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveSharedPayeeSplit, sharedPayeeSplitProblems } from "./lib/shared-payee-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/shared-payee-split.generated.json");
const CHECK = process.argv.includes("--check");

const valueOf = (flag) => {
  const index = process.argv.indexOf(`--${flag}`);
  return index >= 0 ? process.argv[index + 1] : null;
};
const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};
const readJson = (path, label) => {
  if (!path || !existsSync(path)) fail(2, `shared-payee-split: ${label} is missing at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `shared-payee-split: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `shared-payee-split: ${OUT} is missing — run node scripts/gen-shared-payee-split.mjs`);
  const artefact = readJson(OUT, "committed artefact");
  const problems = sharedPayeeSplitProblems(artefact);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`shared-payee-split: ${problem}`);
    fail(1, `shared-payee-split: ${problems.length} problem(s) in the committed artefact`);
  }
  console.log(
    `shared-payee-split: in step — ${artefact.summary.sharedProviders} shared providers; ` +
      `${artefact.summary.withReportPayeeSet} with a provider-report payee set, ${artefact.summary.withChallengePayeeSet} with challenge payees, ` +
      `${artefact.summary.withNoObservedPayeeSet} not observed; ${artefact.summary.withOwnBaseInflowMeasured} own Base payee inflows measured; ` +
      `${artefact.summary.withSharedSetBaseInflowMeasured} shared-set Base inflows measured`,
  );
  process.exit(0);
}

const providersPath = valueOf("providers");
const sweepPath = valueOf("sweep");
const reportsPath = valueOf("reports");
const inflowPath = valueOf("inflow");
if (!providersPath || !sweepPath || !reportsPath || !inflowPath) {
  fail(2, "shared-payee-split: --providers, --sweep, --reports and --inflow are required (or --check)");
}
const providerDoc = readJson(providersPath, "observatory providers");
const providers = Array.isArray(providerDoc) ? providerDoc : Array.isArray(providerDoc.providers) ? providerDoc.providers : null;
if (!providers) fail(2, "shared-payee-split: the observatory providers input carries no providers array");
const sweepDoc = readJson(sweepPath, "host sweep");
const sweepRows = Array.isArray(sweepDoc) ? sweepDoc : Array.isArray(sweepDoc.rows) ? sweepDoc.rows : null;
if (!sweepRows) fail(2, "shared-payee-split: the host sweep input carries no rows array");
if (!existsSync(reportsPath)) fail(2, `shared-payee-split: reports is missing at ${reportsPath}`);
const reportRows = [];
for (const [index, line] of readFileSync(reportsPath, "utf8").split("\n").entries()) {
  if (!line.trim()) continue;
  try {
    reportRows.push(JSON.parse(line));
  } catch (error) {
    fail(2, `shared-payee-split: report line ${index + 1} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
}
const inflow = readJson(inflowPath, "Base inflow table");
const sweepAt = /host-sweep-(\d{4}-\d{2}-\d{2})/.exec(sweepPath)?.[1] ?? "2026-12-20";
const capturedOn = /(\d{4}-\d{2}-\d{2})/.exec(providersPath)?.[1] ?? "2026-12-21";

const artefact = deriveSharedPayeeSplit({ providers, sweepRows, reportRows, inflow, capturedOn, sweepAt });
artefact.sources.observatory.sha256 = sha256(providersPath);
artefact.sources.sweep.sha256 = sha256(sweepPath);
artefact.sources.report.sha256 = sha256(reportsPath);
artefact.sources.inflow.sha256 = sha256(inflowPath);
const problems = sharedPayeeSplitProblems(artefact);
if (problems.length > 0) {
  for (const problem of problems) console.error(`shared-payee-split: ${problem}`);
  fail(1, `shared-payee-split: refusing to write ${problems.length} problem(s)`);
}
writeFileSync(OUT, `${JSON.stringify(artefact, null, 2)}\n`);
console.log(
  `shared-payee-split: wrote ${OUT} — ${artefact.summary.sharedProviders} shared providers, ` +
    `${artefact.summary.withReportPayeeSet} report payee sets, ${artefact.summary.withOwnBaseInflowMeasured} own-payee inflows, ` +
    `${artefact.summary.withSharedSetBaseInflowMeasured} shared-set Base inflows`,
);

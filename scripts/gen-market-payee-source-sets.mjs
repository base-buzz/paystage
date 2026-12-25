#!/usr/bin/env node
/**
 * Generate the #1830 payee-source-sets record from R788's committed research artefact.
 *
 *   node scripts/gen-market-payee-source-sets.mjs            # write the artefact
 *   node scripts/gen-market-payee-source-sets.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Static, no network. The only input is `docs/research/r788-payee-source-sets-2026-12-21.json`;
 * nothing about either payee source is typed here.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { RESEARCH_FILE, derivePayeeSourceSets, sha256, sourceSetProblems } from "./lib/market-payee-source-sets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INPUT_FILE = join(ROOT, RESEARCH_FILE);
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/market-payee-source-sets.generated.json");

export function buildPayeeSourceSets({ researchFile = INPUT_FILE } = {}) {
  const bytes = readFileSync(researchFile);
  const digest = sha256(bytes);
  const research = JSON.parse(bytes.toString("utf8"));
  const record = derivePayeeSourceSets(research);
  record.sources.research = { file: RESEARCH_FILE, sha256: digest };
  const problems = sourceSetProblems(record);
  if (problems.length > 0) throw new Error(`gen-market-payee-source-sets: ${problems.join("; ")}`);
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

const check = process.argv.includes("--check");
const { record, text } = buildPayeeSourceSets();

if (check) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-market-payee-source-sets: the artefact is missing — run `node scripts/gen-market-payee-source-sets.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-market-payee-source-sets: the committed artefact does not re-derive from R788's research artefact");
    console.error("gen-market-payee-source-sets: re-run `node scripts/gen-market-payee-source-sets.mjs` and review the diff");
    process.exit(1);
  }
  const t = record.totals;
  console.log(
    `gen-market-payee-source-sets: ok — ${t.hosts} hosts, ${t.hostsAgree} agree, ${t.hostsReportWider} with report-only payees ` +
      `(${t.reportOnlyEntries} entries), ${t.hostsChallengeUnread} challenge unread`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
const t = record.totals;
console.log(
  `gen-market-payee-source-sets: wrote ${t.hosts} hosts — ${t.hostsAgree} agree, ${t.hostsReportWider} with report-only payees ` +
    `(${t.reportOnlyEntries} entries), ${t.hostsChallengeUnread} challenge unread`,
);

#!/usr/bin/env node
/**
 * Generate the #1578 non-EVM gap record the payee page renders.
 *
 *   node scripts/gen-non-evm-gap.mjs            # write apps/console/src/lib/non-evm-gap.generated.json
 *   node scripts/gen-non-evm-gap.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * The inputs are committed bytes, never a fresh network read: the 2026-12-16 clean pass (the 107
 * non-EVM payees and their 127 hosts) and the dated re-probe record (the 20-host sample the row was
 * filed from and the 2026-12-25 full read). The output is the page's only source for these figures:
 * the page types none of them.
 *
 * Exit 0 written/in step · 1 the inputs are unreadable or the committed copy drifted · 2 usage.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveNonEvmGap, nonEvmGapProblems, nonEvmGapSentence } from "./lib/non-evm-gap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLEAN_PASS = "docs/research/r455-fresh-host-sweep-2026-12-16.json";
const REPROBE = "docs/state/non-evm-host-reprobe-2026-12-25.json";
const OUTPUT = "apps/console/src/lib/non-evm-gap.generated.json";

function readJson(relative, label) {
  const path = join(ROOT, relative);
  if (!existsSync(path)) throw new Error(`gen-non-evm-gap: ${label} is missing at ${relative}`);
  const bytes = readFileSync(path);
  return { json: JSON.parse(bytes.toString("utf8")), sha256: createHash("sha256").update(bytes).digest("hex") };
}

function build() {
  const clean = readJson(CLEAN_PASS, "the 2026-12-16 clean pass");
  const reprobe = readJson(REPROBE, "the non-EVM re-probe record");
  const derived = deriveNonEvmGap(clean.json);
  const sample = reprobe.json.recordedSample ?? {};
  const full = reprobe.json.reprobe ?? {};
  const record = {
    schema: "paystage-non-evm-gap/v1",
    row: 1578,
    label: "skipped_non_evm",
    collected: false,
    payees: derived.payees,
    chains: { solana: derived.chains.solana, stellar: derived.chains.stellar },
    hosts: derived.hosts,
    hostsDate: "2026-12-16",
    rows402: derived.rows402,
    source: { file: CLEAN_PASS, sha256: clean.sha256, date: "2026-12-16" },
    sample: {
      sampled: sample.sampled ?? null,
      alsoEvm: sample.alsoEvm ?? null,
      onlyNonEvm: sample.onlyNonEvm ?? null,
      onlyNonEvmHost: sample.onlyNonEvmHost ?? null,
      date: sample.sampleDate ?? null,
      source: sample.source ?? null,
    },
    fullRead: {
      date: String(reprobe.json.readAt ?? "").slice(0, 10),
      hosts: full.hosts ?? null,
      answered: full.answered ?? null,
      noAnswer: full.noAnswer ?? null,
      alsoEvm: full.alsoEvm ?? null,
      onlyNonEvm: full.onlyNonEvm ?? null,
      sharePct: full.sharePct ?? null,
      file: REPROBE,
      sha256: reprobe.sha256,
    },
    sentence: nonEvmGapSentence(derived),
    notThis: [
      "107 sellers have no payee",
      "the collector covers Solana",
    ],
  };
  const problems = nonEvmGapProblems(record, derived);
  if (problems.length > 0) throw new Error(`gen-non-evm-gap: the record is not publishable:\n  ${problems.join("\n  ")}`);
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

let built;
try {
  built = build();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
const outputPath = join(ROOT, OUTPUT);

if (process.argv.includes("--check")) {
  if (!existsSync(outputPath)) {
    console.error(`gen-non-evm-gap: the artefact is missing at ${OUTPUT} — run \`node scripts/gen-non-evm-gap.mjs\``);
    process.exit(1);
  }
  if (readFileSync(outputPath, "utf8") !== built.text) {
    console.error("gen-non-evm-gap: the committed artefact does not re-derive from the clean pass and the re-probe record");
    console.error("gen-non-evm-gap: re-run `node scripts/gen-non-evm-gap.mjs` and review the diff");
    process.exit(1);
  }
  console.log(`gen-non-evm-gap: ok — ${built.record.sentence}`);
  process.exit(0);
}

writeFileSync(outputPath, built.text);
console.log(`gen-non-evm-gap: wrote ${built.record.sentence}`);

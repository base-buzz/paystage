#!/usr/bin/env node
/**
 * Generate the #1951 Solana shared-leg record from R808's committed research artefact.
 *
 *   node scripts/gen-market-solana-leg.mjs            # write the artefact
 *   node scripts/gen-market-solana-leg.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Static, no network. The only input is `docs/research/r808-solana-leg-2026-12-24.json`;
 * nothing about the Solana leg is typed here.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  deriveSolanaLeg,
  sha256,
  solanaLegProblems,
} from "./lib/market-solana-leg.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INPUT_FILE = join(ROOT, RESEARCH_FILE);
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/market-solana-leg.generated.json");

export function buildSolanaLeg({ researchFile = INPUT_FILE } = {}) {
  const bytes = readFileSync(researchFile);
  const digest = sha256(bytes);
  const research = JSON.parse(bytes.toString("utf8"));
  const record = deriveSolanaLeg(research);
  record.source.sha256 = digest;
  const problems = solanaLegProblems(record);
  if (problems.length > 0) throw new Error(`gen-market-solana-leg: ${problems.join("; ")}`);
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

const check = process.argv.includes("--check");
const { record, text } = buildSolanaLeg();

if (check) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-market-solana-leg: the artefact is missing — run `node scripts/gen-market-solana-leg.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-market-solana-leg: the committed artefact does not re-derive from R808's research artefact");
    console.error("gen-market-solana-leg: re-run `node scripts/gen-market-solana-leg.mjs` and review the diff");
    process.exit(1);
  }
  console.log(
    `gen-market-solana-leg: ok — ${record.wallet.short} $${record.sevenDay.usdc.toLocaleString("en-US")} / ` +
      `${record.sevenDay.transfers7d.toLocaleString("en-US")} transfers / ${record.sevenDay.senders.toLocaleString("en-US")} senders, ` +
      `${record.comparison.solanaShareOfSharedSetPct}% of the shared set, bounded read a lower bound (${record.boundedRead.overBoundPct}% under), ` +
      `${record.sharedSet.hostRecords.map((row) => row.host).join(" + ")}`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
console.log(
  `gen-market-solana-leg: wrote ${record.wallet.short} — $${record.sevenDay.usdc.toLocaleString("en-US")}, ` +
    `${record.sevenDay.transfers7d.toLocaleString("en-US")} transfers, ${record.sevenDay.senders.toLocaleString("en-US")} senders; ` +
    `${record.comparison.solanaShareOfSharedSetPct}% of the shared set; both host records marked`,
);

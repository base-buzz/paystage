#!/usr/bin/env node
/**
 * Generate the R604/R588/R631 non-EVM cohort artefact and add its EVM payees to the collection (#1643).
 *
 *   node scripts/gen-solana-first-evm-cohort.mjs
 *   node scripts/gen-solana-first-evm-cohort.mjs --check
 *
 * Inputs are committed captures: R604 (Base USDC to the 55 EVM payees), R588 (126 Solana-first hosts
 * and their EVM accepts), R631 (the dedicated payees' advertised-price match), R652 (the three
 * dedicated outliers), the other-chain payees state (the 126 hosts), the shared-payee attribution
 * (the 10 shared payees) and the current payee collection.
 *
 * Outputs:
 *   - apps/console/src/lib/solana-first-evm-cohort.generated.json (the page's only figure source)
 *   - docs/state/payee-collection.json (the 49 missing EVM payees, counts, and the cohort block with
 *     each payee's last Base-USDC transfer and 7-day volume)
 *
 * Exit 0 written/checked · 1 drift or a derivation condition failed · 2 unreadable input.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT,
  SOURCES,
  build,
  serialise,
} from './lib/solana-first-evm-cohort.mjs';

const CHECK = process.argv.includes('--check');
let result;
try {
  result = build(ROOT);
} catch (error) {
  console.error(`gen-solana-first-evm-cohort: ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

const collectionText = serialise(result.nextCollection);
const generatedPath = join(ROOT, SOURCES.generated);
const collectionPath = join(ROOT, SOURCES.collection);
const c = result.cohort;
const summary =
  `${c.payees.active} of ${c.payees.total} EVM payees active, ${c.payees.transfers.toLocaleString('en-US')} transfers / ` +
  `${c.payees.usdc.toFixed(2)} USDC; dedicated ${c.dedicated.payees} (${c.dedicated.active} active, ${c.dedicated.usdc.toFixed(2)}), ` +
  `shared ${c.shared.payees} (${c.shared.active} active, ${c.shared.usdc.toFixed(2)}); ` +
  `matched ${c.dedicated.price_match.recorded_path.transfers}/${c.dedicated.price_match.recorded_path.usdc.toFixed(3)} recorded, ` +
  `${c.dedicated.price_match.any_advertised.transfers}/${c.dedicated.price_match.any_advertised.usdc.toFixed(3)} any advertised, ` +
  `outliers ${c.dedicated.price_match.outliers.transfers}/${c.dedicated.price_match.outliers.usdc.toFixed(2)}; ` +
  `collection +${c.collection.added} (${c.collection.before} -> ${c.collection.after})`;

if (CHECK) {
  const problems = [];
  try {
    if (readFileSync(generatedPath, 'utf8') !== result.generatedText) {
      problems.push(`${SOURCES.generated} does not re-derive from the committed captures — re-run this generator`);
    }
  } catch (error) {
    problems.push(`${SOURCES.generated} is unreadable: ${error instanceof Error ? error.message : error}`);
  }
  try {
    if (readFileSync(collectionPath, 'utf8') !== collectionText) {
      problems.push(`${SOURCES.collection} does not match the derived address set and cohort block — re-run this generator`);
    }
  } catch (error) {
    problems.push(`${SOURCES.collection} is unreadable: ${error instanceof Error ? error.message : error}`);
  }
  if (problems.length) {
    for (const problem of problems) console.error(`  FAIL  ${problem}`);
    console.error(`\n-gen-solana-first-evm-cohort: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`gen-solana-first-evm-cohort: ok — ${summary}`);
  process.exit(0);
}

writeFileSync(generatedPath, result.generatedText);
writeFileSync(collectionPath, collectionText);
console.log(`gen-solana-first-evm-cohort: wrote ${summary}`);

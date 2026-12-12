#!/usr/bin/env node
/**
 * The README says "300 merged pull requests". That number is a claim, and the sentence
 * around it already promises it is "derived by a script in CI rather than typed here" —
 * for packages and tools it is; for merged pull requests it was typed, on 2026-11-22.
 *
 *   node scripts/check-readme-pr-count.mjs           # check (CI): exit 0 match · 1 drifted · 2 cannot ask
 *   node scripts/check-readme-pr-count.mjs --write   # rewrite the number and the date
 *   node scripts/check-readme-pr-count.mjs --json
 *
 * Exit 2 is a real state: a rate-limited or offline CI run cannot prove the number right,
 * and "could not check" must never read as "matches".
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const README = join(ROOT, 'README.md');
const REPO = process.env.README_PR_REPO ?? 'base-buzz/paystage';
const WRITE = process.argv.includes('--write');
const JSON_OUT = process.argv.includes('--json');

const live = () => {
  try {
    const out = execFileSync(
      'gh',
      ['api', `search/issues?q=repo:${REPO}+type:pr+is:merged&per_page=1`, '--jq', '.total_count'],
      { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    const n = Number(out);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
};

const source = readFileSync(README, 'utf8');
const claimed = /\*\*([0-9,]+) merged pull requests\*\*/.exec(source)?.[1];
const claimedDate = /Counted from this repository on (\d{4}-\d{2}-\d{2}):/.exec(source)?.[1];

if (claimed === undefined) {
  console.error('readme-pr-count: no "**N merged pull requests**" claim found — exit 2 (nothing to compare)');
  process.exit(2);
}

const actual = live();
if (actual === null) {
  console.error(`readme-pr-count: cannot ask GitHub for ${REPO}'s merged count (no gh, no network, or rate limited) — exit 2, an unknown is not a match`);
  process.exit(2);
}

const claimedN = Number(claimed.replace(/,/g, ''));
const today = new Date().toISOString().slice(0, 10);

if (claimedN === actual) {
  if (JSON_OUT) console.log(JSON.stringify({ claimed: claimedN, actual, claimedDate, match: true }, null, 2));
  else console.log(`readme-pr-count: README ${claimedN} = GitHub ${actual} · ok`);
  process.exit(0);
}

if (WRITE) {
  const next = source
    .replace(/\*\*[0-9,]+ merged pull requests\*\*/, `**${actual.toLocaleString('en-US')} merged pull requests**`)
    .replace(/Counted from this repository on \d{4}-\d{2}-\d{2}:/, `Counted from this repository on ${today}:`);
  writeFileSync(README, next);
  console.log(`readme-pr-count: README updated ${claimedN} -> ${actual}, date -> ${today}`);
  process.exit(0);
}

const drift = actual - claimedN;
console.error(
  `readme-pr-count: README says ${claimedN}, GitHub says ${actual} (${drift > 0 ? '+' : ''}${drift}) — ` +
    `run \`node scripts/check-readme-pr-count.mjs --write\` · exit 1`,
);
process.exit(1);

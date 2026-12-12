#!/usr/bin/env node
/**
 * The README claims "**305 merged pull requests**" on a "Counted on YYYY-MM-DD" date.
 * That number belongs to GitHub, so since #1035 it is fetched and dated rather than typed.
 *
 * Why the date and not today's total: the merged total rises by one on every merge, so a
 * README compared with the live total would turn main red after every PR — a gate that
 * blocks correct work is the failure this repo keeps deleting. Comparing the claim with
 * GitHub's count **on the printed date** is a historical fact that cannot drift. The date
 * is day-granular, so a number written at any moment that day must lie between the count
 * before the day and the count through it; anything outside that range was never true.
 *
 *   node scripts/check-readme-pr-count.mjs           # check (CI): exit 0 ok · 1 wrong or stale · 2 cannot ask
 *   node scripts/check-readme-pr-count.mjs --write   # set the number to today's count, date to today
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
/** Same freshness bound as the drainer-citation check: a dated claim older than this is rot. */
const MAX_AGE_DAYS = 180;

/** Merged-PR total for `qualifier` (a GitHub qualifier suffix such as `+merged:%3C2026-12-12`). */
const mergedCount = (qualifier) => {
  try {
    const q = `repo:${REPO}+type:pr+is:merged${qualifier}`;
    const out = execFileSync(
      'gh',
      ['api', `search/issues?q=${q}&per_page=1`, '--jq', '.total_count'],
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
const claimedDate = /Counted on (\d{4}-\d{2}-\d{2}):/.exec(source)?.[1];

if (claimed === undefined) {
  console.error('readme-pr-count: no "**N merged pull requests**" claim found — exit 2 (nothing to compare)');
  process.exit(2);
}

if (claimedDate === undefined) {
  console.error('readme-pr-count: no "Counted on YYYY-MM-DD:" date found — the count cannot be derived without the day it describes · exit 2');
  process.exit(2);
}

const claimedN = Number(claimed.replace(/,/g, ''));
const today = new Date().toISOString().slice(0, 10);

if (WRITE) {
  const current = mergedCount('');
  if (current === null) {
    console.error(`readme-pr-count: cannot ask GitHub for ${REPO}'s merged count (no gh, no network, or rate limited) — exit 2, an unknown is not a match`);
    process.exit(2);
  }
  const next = source
    .replace(/\*\*[0-9,]+ merged pull requests\*\*/, `**${current.toLocaleString('en-US')} merged pull requests**`)
    .replace(/Counted on \d{4}-\d{2}-\d{2}:/, `Counted on ${today}:`);
  writeFileSync(README, next);
  console.log(`readme-pr-count: README set to ${claimedN} -> ${current}, date -> ${today}`);
  process.exit(0);
}

if (claimedDate > today) {
  console.error(`readme-pr-count: "Counted on ${claimedDate}" is in the future — a claim cannot be dated ahead of the count · exit 1`);
  process.exit(1);
}

// The count before the printed day and the count through it. A number written at any
// moment that day is in [before, through]; the next day's merges change neither bound.
const before = mergedCount(`+merged:%3C${claimedDate}`);
const through = mergedCount(`+merged:%3C%3D${claimedDate}`);
if (before === null || through === null) {
  console.error(`readme-pr-count: cannot ask GitHub for ${REPO}'s merged count (no gh, no network, or rate limited) — exit 2, an unknown is not a match`);
  process.exit(2);
}

if (claimedN < before || claimedN > through) {
  console.error(
    `readme-pr-count: README says ${claimedN}, but GitHub's merged count on ${claimedDate} ran ${before}–${through} — ` +
      `${claimedN} was never the count that day · run \`node scripts/check-readme-pr-count.mjs --write\` · exit 1`,
  );
  process.exit(1);
}

const ageDays = Math.floor((Date.parse(today) - Date.parse(claimedDate)) / 86_400_000);
if (ageDays > MAX_AGE_DAYS) {
  console.error(
    `readme-pr-count: README ${claimedN} is consistent with ${claimedDate}, but that date is ${ageDays} days old ` +
      `(limit ${MAX_AGE_DAYS}) — run \`node scripts/check-readme-pr-count.mjs --write\` · exit 1`,
  );
  process.exit(1);
}

if (JSON_OUT) console.log(JSON.stringify({ claimed: claimedN, before, through, claimedDate, match: true }, null, 2));
else console.log(`readme-pr-count: README ${claimedN} is within GitHub's ${claimedDate} range ${before}–${through} · ok`);
process.exit(0);

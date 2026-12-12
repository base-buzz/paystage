import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('./check-readme-pr-count.mjs', import.meta.url).pathname;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const freshDate = day(-1);
const tomorrow = day(1);

// A fixture repo whose README carries a claim, plus a fake `gh` on PATH. The fake answers
// the three queries the checker makes: before the day, through the day, and (for --write)
// the live total. It records its arguments so a test can prove which query was asked.
function fixture({ claimed, before, through, current = through, ghWorks = true, date = freshDate }) {
  const dir = mkdtempSync(join(tmpdir(), 'readme-count-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(
    join(dir, 'README.md'),
    `Counted on ${date}: **${claimed} merged pull requests**, **16 packages** in this repository.\n`,
  );
  // copy the script so ROOT resolves to the fixture
  writeFileSync(join(dir, 'scripts/check-readme-pr-count.mjs'), readFileSync(script, 'utf8'));
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const log = join(dir, 'gh-args.log');
  const answers = ghWorks
    ? `case "$2" in
  *%3C%3D*) printf '%s\\n' "${through}" ;;
  *%3C*)    printf '%s\\n' "${before}" ;;
  *)        printf '%s\\n' "${current}" ;;
esac
`
    : 'exit 1\n';
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n${answers}`);
  execFileSync('chmod', ['+x', join(bin, 'gh')]);
  return { dir, bin, log };
}

const run = ({ dir, bin, log }, args = []) => {
  try {
    const out = execFileSync('node', [join(dir, 'scripts/check-readme-pr-count.mjs'), ...args], {
      cwd: dir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    return { code: 0, out, log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}`, log: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  }
};

test('a matching count exits 0', () => {
  const r = run(fixture({ claimed: 305, before: 303, through: 305 }));
  assert.equal(r.code, 0);
});

test('a number the repository held earlier on the day exits 0', () => {
  // Day-granular date: 303 was true at the start of the day, 305 by the end.
  const r = run(fixture({ claimed: 303, before: 303, through: 305 }));
  assert.equal(r.code, 0);
});

test('a count above the day range exits 1 and names the range', () => {
  const r = run(fixture({ claimed: 306, before: 303, through: 305 }));
  assert.equal(r.code, 1);
  assert.match(r.out, /README says 306, but GitHub's merged count on \d{4}-\d{2}-\d{2} ran 303–305/);
});

test('a count below the day range exits 1', () => {
  const r = run(fixture({ claimed: 300, before: 303, through: 305 }));
  assert.equal(r.code, 1);
  assert.match(r.out, /300 was never the count that day/);
});

test('the check asks for the count on the printed date, not today\'s total', () => {
  // This is the guard against the design that reds main after every merge.
  const r = run(fixture({ claimed: 305, before: 303, through: 305 }));
  assert.equal(r.code, 0);
  assert.match(r.log, new RegExp(`merged:%3C${freshDate}`));
  assert.match(r.log, new RegExp(`merged:%3C%3D${freshDate}`));
});

test('--write sets the number to the live count and the date to today', () => {
  const f = fixture({ claimed: 300, before: 303, through: 305, current: 305 });
  const r = run(f, ['--write']);
  assert.equal(r.code, 0);
  assert.match(r.out, /README set to 300 -> 305/);
  const readme = readFileSync(join(f.dir, 'README.md'), 'utf8');
  assert.match(readme, /\*\*305 merged pull requests\*\*/);
  assert.match(readme, new RegExp(`Counted on ${day(0)}:`));
  assert.doesNotMatch(readme, new RegExp(`Counted on ${freshDate}:`));
});

test('a failed gh call exits 2, never 0 — an unknown is not a match', () => {
  const r = run(fixture({ claimed: 305, before: 303, through: 305, ghWorks: false }));
  assert.equal(r.code, 2);
  assert.match(r.out, /exit 2, an unknown is not a match/);
});

test('a dated claim older than 180 days exits 1 as stale', () => {
  const r = run(fixture({ claimed: 305, before: 303, through: 305, date: '2025-01-01' }));
  assert.equal(r.code, 1);
  assert.match(r.out, /days old \(limit 180\)/);
});

test('a counted-on date in the future exits 1', () => {
  const r = run(fixture({ claimed: 305, before: 305, through: 305, date: tomorrow }));
  assert.equal(r.code, 1);
  assert.match(r.out, /is in the future/);
});

test('the real README carries the claim and the date this checker rewrites', () => {
  // The fixtures once said "Counted from this repository on ..." while the real README
  // said "Counted on ...", so --write updated the number and silently left the old date.
  // This test is the parity guard between the sentence and the regexes.
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /\*\*[0-9,]+ merged pull requests\*\*/);
  assert.match(readme, /Counted on \d{4}-\d{2}-\d{2}:/);
});

test('--write refuses rather than leave a stale date when the date sentence is missing', () => {
  const f = fixture({ claimed: 300, before: 303, through: 305 });
  writeFileSync(join(f.dir, 'README.md'), 'Counted: **300 merged pull requests**\n');
  const r = run(f, ['--write']);
  assert.equal(r.code, 2);
  assert.match(r.out, /cannot be derived without the day/);
});

test('a README with no claim exits 2 rather than passing', () => {
  const f = fixture({ claimed: 1, before: 1, through: 1 });
  writeFileSync(join(f.dir, 'README.md'), 'no claim here\n');
  assert.equal(run(f).code, 2);
});

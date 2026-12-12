import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('./check-readme-pr-count.mjs', import.meta.url).pathname;

// A fixture repo whose README carries a claim, plus a fake `gh` on PATH that answers a number.
function fixture({ claimed, actual, ghWorks = true }) {
  const dir = mkdtempSync(join(tmpdir(), 'readme-count-'));
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(
    join(dir, 'README.md'),
    `Counted from this repository on 2025-01-01: **${claimed} merged pull requests**, **14 published packages**.\n`,
  );
  // copy the script so ROOT resolves to the fixture
  writeFileSync(join(dir, 'scripts/check-readme-pr-count.mjs'), readFileSync(script, 'utf8'));
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, 'gh'),
    ghWorks ? `#!/bin/sh\nprintf '%s\\n' "${actual}"\n` : `#!/bin/sh\nexit 1\n`,
  );
  execFileSync('chmod', ['+x', join(bin, 'gh')]);
  return { dir, bin };
}

const run = ({ dir, bin }, args = []) => {
  try {
    const out = execFileSync('node', [join(dir, 'scripts/check-readme-pr-count.mjs'), ...args], {
      cwd: dir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
};

test('a matching count exits 0', () => {
  const r = run(fixture({ claimed: 305, actual: 305 }));
  assert.equal(r.code, 0);
});

test('a drifted count exits 1 and names both numbers', () => {
  const r = run(fixture({ claimed: 300, actual: 305 }));
  assert.equal(r.code, 1);
  assert.match(r.out, /README says 300, GitHub says 305 \(\+5\)/);
});

test('--write updates both the number and the counted-on date', () => {
  const f = fixture({ claimed: 300, actual: 305 });
  assert.equal(run(f, ['--write']).code, 0);
  const readme = readFileSync(join(f.dir, 'README.md'), 'utf8');
  assert.match(readme, /\*\*305 merged pull requests\*\*/);
  assert.doesNotMatch(readme, /Counted from this repository on 2025-01-01:/);
});

test('a failed gh call exits 2, never 0 — an unknown is not a match', () => {
  const r = run(fixture({ claimed: 305, actual: 0, ghWorks: false }));
  assert.equal(r.code, 2);
  assert.match(r.out, /exit 2, an unknown is not a match/);
});

test('a README with no claim exits 2 rather than passing', () => {
  const f = fixture({ claimed: 1, actual: 1 });
  writeFileSync(join(f.dir, 'README.md'), 'no claim here\n');
  assert.equal(run(f).code, 2);
});

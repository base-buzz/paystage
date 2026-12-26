#!/usr/bin/env node
/**
 * #1226 fixtures: a findings predicate citing `R<n>` must land on a real `docs/research/r<n>-*.md`,
 * the check stops at one hop, and the back catalogue is grandfathered as #1187 does.
 *
 * Runs the executable, not a copy of its logic — the exit code is the contract.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditFindingPredicates } from './lib/finding-predicates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = join(ROOT, 'scripts/check-finding-predicates.mjs');
const FIXTURES = join(ROOT, 'scripts/fixtures/finding-predicates');

function run(args) {
  try {
    const out = execFileSync(process.execPath, [CHECK, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

const fixture = (name) => run(['--dir', join(FIXTURES, name)]);

test('a citation to an existing findings file passes (exit 0)', () => {
  const result = fixture('existing');
  assert.equal(result.code, 0, result.out);
});

test('a citation to a missing findings file fails (exit 10)', () => {
  const result = fixture('missing');
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /r901-cites-missing\.md:3/);
  assert.match(result.out, /predicate cites R230 but docs\/research\/r230-\*\.md does not exist/);
});

test('the check stops at one hop and never chases a second', () => {
  // r901 cites R100, which exists. R100's body cites missing R999, but R100 is grandfathered, so if
  // the check followed the second hop it would fail; one hop returns clean.
  const result = fixture('one-hop');
  assert.equal(result.code, 0, result.out);
});

test('a second subject with its own missing citation is blamed on that file, not the first hop', () => {
  // r901 cites existing R902; r902 itself cites missing R230. Only r902 is at fault.
  const result = fixture('second-hop');
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /r902-second\.md/);
  assert.doesNotMatch(result.out, /r901-first\.md/);
});

test('the back catalogue before R158 is grandfathered', () => {
  const result = fixture('grandfathered');
  assert.equal(result.code, 0, result.out);
});

test('a set declaration whose source cites a missing subject fails', () => {
  const result = fixture('set-predicate');
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /r901-set-cites-missing\.md:5/);
  assert.match(result.out, /R230/);
});

test('the audit checks only existence of the cited subject', () => {
  const result = auditFindingPredicates([
    { name: 'r901-first.md', body: 'We probed 34 hosts from R902.\n' },
    { name: 'r902-second.md', body: 'We probed 12 hosts from R230.\n' },
  ]);
  assert.deepEqual(result.problems.map((p) => p.file), ['r902-second.md']);
});

test('an r808-shaped predicate citing committed paths passes (exit 0)', () => {
  const result = fixture('r808-resolved');
  assert.equal(result.code, 0, result.out);
});

test('an r808-shaped predicate citing missing R794 and R728 fails on both (exit 10)', () => {
  const result = fixture('r808-missing');
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /r901-solana-leg\.md:3/);
  assert.match(result.out, /predicate cites R794/);
  assert.match(result.out, /predicate cites R728/);
});

test('the real tree passes', () => {
  const dir = join(ROOT, 'docs/research');
  if (existsSync(dir)) {
    const files = readdirSync(dir)
      .filter((name) => /^r\d+-.*\.md$/i.test(name))
      .map((name) => ({ name, body: readFileSync(join(dir, name), 'utf8') }));
    const result = auditFindingPredicates(files);
    assert.deepEqual(result.problems, []);
  }
  assert.equal(run([]).code, 0);
});

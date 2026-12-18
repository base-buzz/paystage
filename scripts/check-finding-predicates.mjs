#!/usr/bin/env node
/**
 * #1226 — refuse a findings predicate that cites `R<n>` with no file, and stop at one hop.
 *
 * A findings file whose predicate (a population count sentence or a `## Sets` declaration) cites
 * another subject `R<n>` fails when `docs/research/r<n>-*.md` does not exist. The check resolves one
 * hop — existence of the cited file — and never chases that file's own citations. The back catalogue
 * is grandfathered by subject sequence (<R158), exactly as #1187 does; this is forward-only.
 *
 *   node scripts/check-finding-predicates.mjs                 # docs/research in this repo
 *   node scripts/check-finding-predicates.mjs --dir <dir>     # a fixture or another findings tree
 *   node scripts/check-finding-predicates.mjs --json
 *
 * Exit 0 clean · 10 a citation to a subject with no file · 2 the findings directory is unreadable.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GRANDFATHER_BEFORE, auditFindingPredicates, isFindingsFile } from './lib/finding-predicates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
};

const dirArg = flag('dir') ?? flag('root');
const DIR = dirArg ? resolve(process.cwd(), dirArg) : join(ROOT, 'docs/research');

if (!existsSync(DIR) || !statSync(DIR).isDirectory()) {
  if (dirArg) {
    console.error(`check-finding-predicates: findings directory is missing — ${DIR}`);
    process.exit(2);
  }
  // The public paystage tree carries no findings catalogue after the moat move; only an explicit
  // --dir fixture demands the directory be readable.
  console.log(`check-finding-predicates: no findings directory at ${DIR} — nothing to check`);
  process.exit(0);
}

let names;
try {
  names = readdirSync(DIR).filter(isFindingsFile).sort();
} catch (error) {
  console.error(`check-finding-predicates: cannot read ${DIR} — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const files = [];
for (const name of names) {
  try {
    files.push({ name, body: readFileSync(join(DIR, name), 'utf8') });
  } catch (error) {
    console.error(`check-finding-predicates: cannot read ${join(DIR, name)} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const result = auditFindingPredicates(files);

if (JSON_OUT) {
  console.log(JSON.stringify(result, null, 1));
} else {
  console.log(
    `finding predicates: ${result.findings} findings file(s) · ${result.grandfathered} grandfathered (<R${GRANDFATHER_BEFORE}) · ` +
      `${result.checked} checked · ${result.citations} citation(s) · ${result.problems.length} problem(s)`,
  );
  for (const problem of result.problems) {
    console.log(`  FAIL ${problem.file}:${problem.line} — ${problem.why}`);
  }
}
process.exit(result.problems.length ? 10 : 0);

#!/usr/bin/env node
/**
 * Does a landing file declare its population and how it was obtained?
 *
 * R358 measured the corpus: 0 of 299 findings files carry a `## Sets` block, while 25 of 34
 * sampled landing files state a population and its acquisition in one sentence. Requiring a
 * heading would fail the whole corpus, so this check reads the declaration as written:
 *
 *   - a markdown file passes when one clause states a population and its acquisition;
 *   - an inherited set passes only when the declaring subject is named;
 *   - a population named without an acquisition fails (the r53 shape);
 *   - a JSON file with `population` and `method` keys passes;
 *   - a file declaring `type: document-reading` or `type: template` is skipped, not failed (#1238).
 *
 * The whole file is read, including the opening tagline.
 *
 *   node scripts/check-finding-sets.mjs
 *   node scripts/check-finding-sets.mjs --dir <fixture-dir>
 *   node scripts/check-finding-sets.mjs --json
 *
 * Exit 0 clean · 10 a landing file without a declaration · 2 unreadable input.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditDeclarations } from "./lib/finding-sets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const JSON_OUT = argv.includes("--json");
const dirFlag = argv.indexOf("--dir");

if (dirFlag >= 0 && !argv[dirFlag + 1]) {
  console.error("check-finding-sets: --dir needs a directory");
  process.exit(2);
}
const DIR = dirFlag >= 0 ? resolve(process.cwd(), argv[dirFlag + 1]) : join(ROOT, "docs/research");

if (!existsSync(DIR) || !statSync(DIR).isDirectory()) {
  console.error(`check-finding-sets: ${DIR} does not exist`);
  process.exit(2);
}

const names = readdirSync(DIR)
  .filter((name) => /^r\d+-.*\.(?:md|json)$/i.test(name))
  .sort();

const files = [];
for (const name of names) {
  try {
    files.push({ path: name, body: readFileSync(join(DIR, name), "utf8") });
  } catch (error) {
    console.error(`check-finding-sets: cannot read ${name} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const result = auditDeclarations(files);
if (JSON_OUT) {
  console.log(JSON.stringify({
    dir: DIR,
    files: result.files,
    checked: result.checked,
    exempt: result.exempt,
    flagged: result.problems.length,
    problems: result.problems,
  }, null, 1));
} else {
  console.log(`finding sets: ${result.files} landing file(s) scanned · ${result.checked} checked · ${result.exempt} exempt · ${result.problems.length} flagged`);
  for (const problem of result.problems) console.log(`  ${problem.file}: ${problem.why}`);
}
process.exit(result.problems.length > 0 ? 10 : 0);

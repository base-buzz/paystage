#!/usr/bin/env node
/**
 * #1208 — one id namespace for a set, shared by findings `## Sets` blocks and the page figure register.
 *
 * The row's contract:
 *   - a findings file that reports a set declares `## Sets` with `figure.<id>` ids and
 *     population/unit/window/source;
 *   - the page register (#1101) uses the same ids;
 *   - this check fails when the same id carries two definitions across files, or when a findings
 *     set id is absent from the register once the register exists;
 *   - a fixture with two definitions of one id fails and one with a single definition passes.
 *
 * #1101's `figure-register.generated.json` is not on this branch; the row's drop-if says the
 * findings `## Sets` template and the id convention ship first, and the cross-check follows when
 * the register lands. So an absent register is reported and skipped here, while a register that
 * exists (or a fixture-provided one) is enforced.
 *
 *   node scripts/check-set-figure-ids.mjs
 *   node scripts/check-set-figure-ids.mjs --findings <dir> --register <file>
 *   node scripts/check-set-figure-ids.mjs --fixture <dir>     # <dir>/findings/*.md + optional register.json
 *   node scripts/check-set-figure-ids.mjs --json
 *
 * Exit 0 clean · 10 a definition/id violation · 2 an input is unreadable.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { auditSetFigureIds } from "./lib/set-figure-ids.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FINDINGS = join(ROOT, "docs/research");
const DEFAULT_REGISTER = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes("--json");
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

function readFindings(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`set-figure-ids: findings directory is missing — ${dir}`);
    process.exit(2);
  }
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".md") || name.startsWith("_")) continue;
    const full = join(dir, name);
    if (!statSync(full).isFile()) continue;
    try {
      files.push({ path: join(basename(dir), name), body: readFileSync(full, "utf8") });
    } catch (error) {
      console.error(`set-figure-ids: cannot read ${full} — ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
  }
  return files;
}

function readRegister(file, { required }) {
  if (!existsSync(file)) {
    if (required) {
      console.error(`set-figure-ids: figure register is missing — ${file}`);
      process.exit(2);
    }
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`set-figure-ids: figure register is unreadable — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const fixture = flag("fixture");
let findingsDir;
let registerFile;
let registerRequired;

if (fixture) {
  const dir = resolve(process.cwd(), fixture);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`set-figure-ids: fixture directory is missing — ${dir}`);
    process.exit(2);
  }
  const nested = join(dir, "findings");
  findingsDir = existsSync(nested) && statSync(nested).isDirectory() ? nested : dir;
  const candidate = join(dir, "register.json");
  registerFile = existsSync(candidate) ? candidate : null;
  registerRequired = false;
  if (registerFile === null) {
    registerFile = join(dir, "register.json");
  }
} else {
  findingsDir = flag("findings") ? resolve(process.cwd(), flag("findings")) : (process.env.FINDINGS_DIR ? resolve(process.env.FINDINGS_DIR) : DEFAULT_FINDINGS);
  registerFile = flag("register") ? resolve(process.cwd(), flag("register")) : (process.env.FIGURE_REGISTER ? resolve(process.env.FIGURE_REGISTER) : DEFAULT_REGISTER);
  registerRequired = Boolean(flag("register") || process.env.FIGURE_REGISTER);
}

const findings = readFindings(findingsDir);
const register = readRegister(registerFile, { required: registerRequired });
const result = auditSetFigureIds({ findings, register });

if (JSON_OUT) {
  console.log(JSON.stringify({
    findingsFiles: findings.length,
    declarations: result.declarations,
    registerPresent: result.registerPresent,
    problems: result.problems,
  }, null, 1));
} else {
  console.log(
    `set-figure-ids: ${findings.length} findings file(s), ${result.declarations} declared set(s); ` +
      (result.registerPresent
        ? "figure register present — ids and definitions cross-checked."
        : "figure register absent — findings Template/id convention only; cross-check waits for #1101."),
  );
  if (result.problems.length > 0) {
    console.error(`set-figure-ids: ${result.problems.length} problem(s):`);
    for (const problem of result.problems) console.error(`  · ${problem}`);
  }
}

process.exit(result.problems.length > 0 ? 10 : 0);

#!/usr/bin/env node
/**
 * One column, one decoder (#1106).
 *
 * `public.events.amount_usdc` is `numeric(18,6)`. Two ways of reading it existed at once: the accrual
 * selected it as text and parsed integer micro-USDC with `decimalToMinor`, while the board, the settled
 * statement and the attribution table took PostgREST's JSON float and did `Number(...)` on it. The same
 * money then had two values — `0.002 × 41` is exactly `82000n` micro-USDC and `0.08199999999999999` in
 * doubles — so a statement and a board could disagree about the same settlements. This check is the
 * guard for that class of bug, not for the three sites that had it.
 *
 * What it refuses, in every `.ts`/`.tsx` under `apps/console/src`:
 *
 *   1. **a select list that names `amount_usdc` without `::text`** — PostgREST then decodes `numeric` as
 *      a JSON float, and no later code can recover the value it rounded;
 *   2. **`Number(...)` or `parseFloat(...)` applied to `amount_usdc`** — a float conversion of the column
 *      (or of the text it arrives in) unless the argument goes through `decimalToMinor`/`BigInt` first;
 *   3. **a dynamically built select list** (`select=${...}`) in a file that never mentions
 *      `amount_usdc::text` — the checker cannot see into the join, so the file must carry the cast where
 *      the columns are declared.
 *
 * Usage:
 *
 *   node scripts/check-numeric-boundary.mjs                      # scan the repo (the CI call)
 *   node scripts/check-numeric-boundary.mjs --root <dir>         # scan another tree
 *   node scripts/check-numeric-boundary.mjs --fixture pass       # hermetic fixtures, no repo read
 *   node scripts/check-numeric-boundary.mjs --fixture missing-cast
 *   node scripts/check-numeric-boundary.mjs --fixture float-read
 *
 * Exit codes: `0` clean · `10` a boundary violation · `2` usage error or a scan that found nothing (a
 * check looking in the wrong place must not report success).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The console is where the column is read. Every reader of `events` lives under this path. */
const SCAN_DIR = join("apps/console/src");
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "out"]);

/**
 * Hermetic fixtures. They are sources *in memory* on purpose: the fixture mode must prove the rules
 * without depending on the repository, so it still runs when the tree is red or missing.
 */
const FIXTURES = {
  pass: {
    "src/lib/reader.ts": [
      'const QUERY = "select=tx_hash,ts,amount_usdc::text,pay_to" + "&network=eq.eip155:8453";',
      "const minor = decimalToMinor(row.amount_usdc);",
      "const usd = Number(decimalToMinor(row.amount_usdc) ?? 0n) / 1_000_000;",
      "",
    ].join("\n"),
  },
  "missing-cast": {
    "src/lib/reader.ts": 'const QUERY = "select=tx_hash,ts,amount_usdc,pay_to&network=eq.eip155:8453";\n',
  },
  "float-read": {
    "src/lib/reader.ts": [
      'const QUERY = "select=tx_hash,ts,amount_usdc::text,pay_to";',
      "const total = rows.reduce((sum, row) => sum + Number(row.amount_usdc), 0);",
      "",
    ].join("\n"),
  },
};

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " ")).replace(/(?<!:)\/\/[^\n]*/g, "");

/** Line number of an offset, for a message a reader can act on. */
function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source[i] === "\n") line += 1;
  return line;
}

/** True when `amount_usdc` at `index` is followed by the cast, allowing the `column:alias::text` form. */
function castFollows(text, index) {
  const tail = text.slice(index + "amount_usdc".length);
  return /^(?::[A-Za-z_][\w]*)?::text\b/.test(tail);
}

/**
 * Rule 1: a select list that names the column must cast it.
 *
 * Only the select clause is examined (`select=…` up to the first `&`), because the same string carries
 * filters like `&amount_usdc=gt.0`, which are not a decode and must not be cast.
 */
function selectViolations(path, source, raw) {
  const found = [];
  const literal = /(["'`])((?:(?!\1)[\s\S])*?)\1/g;
  let match;
  while ((match = literal.exec(raw)) !== null) {
    const body = match[2];
    const selectAt = body.indexOf("select=");
    if (selectAt === -1) continue;
    const amp = body.indexOf("&", selectAt);
    const clause = body.slice(selectAt, amp === -1 ? body.length : amp);
    for (let at = clause.indexOf("amount_usdc"); at !== -1; at = clause.indexOf("amount_usdc", at + 1)) {
      if (castFollows(clause, at)) continue;
      const offset = match.index + match[0].indexOf(body) + selectAt + at;
      found.push({
        rule: "select-without-text",
        file: path,
        line: lineAt(raw, offset),
        detail: `select list names amount_usdc without ::text: ${clause.trim()}`,
      });
    }
  }
  return found;
}

/** Rule 3: a dynamic select gets the cast somewhere in the file, because the join cannot be read. */
function dynamicSelectViolations(path, raw) {
  if (!/\bamount_usdc\b/.test(raw)) return [];
  if (!/select=\$\{/.test(raw)) return [];
  if (/amount_usdc(?::[A-Za-z_][\w]*)?::text/.test(raw)) return [];
  return [
    {
      rule: "dynamic-select-without-text",
      file: path,
      line: lineAt(raw, raw.indexOf("select=${")),
      detail: "a dynamically built select list has no amount_usdc::text anywhere in the file",
    },
  ];
}

/**
 * Rule 2: no float conversion of the column.
 *
 * The argument span is matched with one level of nested parentheses, which covers `Number(row.x ?? 0)`
 * and `parseFloat(String(row.x))`, and an argument that calls `decimalToMinor`/`BigInt` is allowed —
 * that is the exact decode, and the number it returns is a display derivative, not the column.
 */
function floatViolations(path, source, raw) {
  const found = [];
  const call = /(Number|parseFloat)\s*\(((?:[^()]|\([^()]*\))*)\)/g;
  let match;
  while ((match = call.exec(source)) !== null) {
    const argument = match[2];
    if (!/\bamount_usdc\b/.test(argument)) continue;
    if (/\b(decimalToMinor|decimalToMinorOrNull|BigInt)\s*\(/.test(argument)) continue;
    found.push({
      rule: "float-conversion",
      file: path,
      line: lineAt(raw, match.index),
      detail: `${match[1]}() applied to amount_usdc without the integer decoder: ${match[0].replace(/\s+/g, " ").slice(0, 120)}`,
    });
  }
  return found;
}

/** Every `.ts`/`.tsx` under a directory, sorted so the output is stable. */
function sources(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(current, entry);
      const info = statSync(full);
      if (info.isDirectory()) walk(full);
      else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) files.push(full);
    }
  };
  walk(dir);
  return files.sort();
}

function scan(root) {
  const dir = join(root, SCAN_DIR);
  if (!existsSync(dir)) return { ok: false, reason: `no ${SCAN_DIR} under ${root}` };
  const files = sources(dir);
  if (files.length === 0) return { ok: false, reason: `${SCAN_DIR} holds no .ts or .tsx files` };
  const violations = [];
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    const code = stripComments(raw);
    const display = relative(root, file);
    violations.push(...selectViolations(display, code, raw));
    violations.push(...dynamicSelectViolations(display, raw));
    violations.push(...floatViolations(display, code, raw));
  }
  return { ok: true, files: files.length, violations };
}

function scanFixture(name) {
  const files = FIXTURES[name];
  if (!files) return null;
  const violations = [];
  for (const [display, raw] of Object.entries(files)) {
    const code = stripComments(raw);
    violations.push(...selectViolations(display, code, raw));
    violations.push(...dynamicSelectViolations(display, raw));
    violations.push(...floatViolations(display, code, raw));
  }
  return { ok: true, files: Object.keys(files).length, violations };
}

function usage(message) {
  console.error(`numeric-boundary: ${message}`);
  console.error("usage: node scripts/check-numeric-boundary.mjs [--root <dir>] [--fixture pass|missing-cast|float-read]");
  process.exit(2);
}

function main(argv) {
  let root = ROOT;
  let fixture = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      const value = argv[i + 1];
      if (!value) usage("--root needs a directory");
      root = resolve(value);
      i += 1;
    } else if (arg === "--fixture") {
      const value = argv[i + 1];
      if (!value) usage("--fixture needs a name");
      fixture = value;
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log("node scripts/check-numeric-boundary.mjs [--root <dir>] [--fixture pass|missing-cast|float-read]");
      process.exit(0);
    } else {
      usage(`unknown argument: ${arg}`);
    }
  }

  let result;
  if (fixture !== null) {
    result = scanFixture(fixture);
    if (result === null) usage(`no such fixture: ${fixture}`);
  } else {
    result = scan(root);
  }

  if (!result.ok) {
    console.error(`numeric-boundary: ${result.reason} — the check is looking in the wrong place`);
    process.exit(2);
  }

  if (result.violations.length === 0) {
    console.log(`numeric-boundary: ${result.files} file(s) scanned, every amount_usdc read is exact`);
    process.exit(0);
  }

  for (const violation of result.violations) {
    console.error(`numeric-boundary: ${violation.file}:${violation.line}: ${violation.rule} — ${violation.detail}`);
  }
  console.error(
    `numeric-boundary: ${result.violations.length} violation(s). Select amount_usdc::text and parse it with decimalToMinor; never Number(...) the column.`,
  );
  process.exit(10);
}

main(process.argv.slice(2));

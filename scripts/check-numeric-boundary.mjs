#!/usr/bin/env node
/**
 * The numeric boundary for `events.amount_usdc` (#1106).
 *
 * `public.events.amount_usdc` is `numeric(18,6)`. PostgREST decodes a `numeric` as a JSON number
 * unless the select casts it, so a read that forgets `::text` hands the app a float and the exactness
 * is gone before any code runs. The same is true of `Number(row.amount_usdc)` / `parseFloat(...)`:
 * even a cast string loses precision the moment it becomes a double.
 *
 * This check fails (exit 10) on either shape:
 *
 *   1. a `select=` string that asks for `amount_usdc` without `::text` — including a column array
 *      that is joined into a select;
 *   2. `Number(` or `parseFloat(` applied to a value named `amount_usdc`.
 *
 * Usage:
 *
 *   node scripts/check-numeric-boundary.mjs                 # default: every app's src and tests
 *   node scripts/check-numeric-boundary.mjs <file-or-dir>…  # explicit roots (used by the fixture test)
 *
 * The scan is deliberately syntactic. A select assembled from a variable this check cannot see is a
 * limit of the check, not a pass: the TS reads that matter are literals or one `.join(",")` away.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const EXIT_VIOLATION = 10;
const EXIT_USAGE = 2;
const REPO_ROOT = new URL("..", import.meta.url).pathname;
const DEFAULT_ROOTS = ["apps/console/src", "apps/console/tests", "apps/hosted/src", "apps/hosted/tests"];
const SKIP = new Set(["node_modules", ".next", "dist", ".turbo", "coverage"]);

/** Every .ts/.tsx file under a path, in a stable order. */
function filesUnder(path) {
  let info;
  try {
    info = statSync(path);
  } catch {
    return [];
  }
  if (info.isFile()) return /\.(ts|tsx)$/.test(path) ? [path] : [];
  const out = [];
  for (const entry of readdirSync(path).sort()) {
    if (SKIP.has(entry)) continue;
    out.push(...filesUnder(join(path, entry)));
  }
  return out;
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source.charCodeAt(i) === 10) line += 1;
  return line;
}

/** A line that is prose (comment) rather than code, so a comment cannot fail the build. */
function commentLineAt(source, index) {
  const start = source.lastIndexOf("\n", index - 1) + 1;
  const line = source.slice(start, source.indexOf("\n", index) === -1 ? source.length : source.indexOf("\n", index)).trim();
  return line.startsWith("//") || line.startsWith("*") || line.startsWith("/*");
}

/**
 * String literals (single, double, and template) with their offsets.
 *
 * A real walk, not a regex: an apostrophe in a comment ("doesn't") otherwise opens a phantom string
 * and the select scan reports prose. Comments are skipped; a template literal is kept whole.
 */
function stringLiterals(source) {
  const literals = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === "/" && next === "/") {
      i = source.indexOf("\n", i);
      if (i === -1) break;
      continue;
    }
    if (char === "/" && next === "*") {
      i = source.indexOf("*/", i + 2);
      if (i === -1) break;
      i += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      const start = i;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === char) {
          i += 1;
          break;
        }
        i += 1;
      }
      literals.push({ text: source.slice(start, i), index: start });
      continue;
    }
    i += 1;
  }
  return literals;
}

function scanFile(file) {
  const source = readFileSync(file, "utf8");
  const violations = [];
  const push = (index, rule, detail) =>
    violations.push({ file: relative(process.cwd(), file) || file, line: lineOf(source, index), rule, detail });

  const literals = stringLiterals(source);

  // 1. `Number(` / `parseFloat(` on `amount_usdc`, in code only. String literals are blanked so a
  //    test name or an error message that says "Number() on amount_usdc" is not a violation.
  let masked = source;
  for (const literal of literals) {
    masked = masked.slice(0, literal.index) + " ".repeat(literal.text.length) + masked.slice(literal.index + literal.text.length);
  }
  const floatCall = /\b(?:Number|parseFloat)\s*\(\s*[^;\n]{0,160}?\bamount_usdc\b/g;
  let match;
  while ((match = floatCall.exec(masked)) !== null) {
    if (commentLineAt(masked, match.index)) continue;
    push(match.index, "float-cast", `${match[0].trim()} converts amount_usdc to a float`);
  }

  // 2. The select list itself names amount_usdc without the ::text cast. Only the part of the
  //    query before the first `&` is the column list, so a filter (`&amount_usdc=gt.0`) is not one.
  let dynamicSelectJoin = false;
  for (const literal of literals) {
    const content = literal.text.slice(1, -1);
    const selectAt = content.indexOf("select=");
    if (selectAt === -1) continue;
    if (/\$\{[^}]*\.join\s*\(/.test(content)) dynamicSelectJoin = true;
    const rest = content.slice(selectAt);
    const amp = rest.indexOf("&");
    const selectList = amp === -1 ? rest : rest.slice(0, amp);
    const column = /amount_usdc(?!::text)/g;
    let columnMatch;
    while ((columnMatch = column.exec(selectList)) !== null) {
      push(
        literal.index + 1 + selectAt + columnMatch.index,
        "select-without-text",
        `select asks for amount_usdc without ::text`,
      );
    }
  }

  // 3. A column list joined into a select: `"amount_usdc"` must itself carry the cast.
  if (dynamicSelectJoin) {
    for (const literal of literals) {
      if (literal.text === '"amount_usdc"' || literal.text === "'amount_usdc'") {
        push(literal.index, "column-without-text", "a select column array carries amount_usdc without ::text");
      }
    }
  }

  return violations;
}

const args = process.argv.slice(2);
const roots = (args.length > 0 ? args : DEFAULT_ROOTS).map((root) =>
  root.startsWith("/") ? root : join(REPO_ROOT, root),
);
const files = roots.flatMap(filesUnder);
if (files.length === 0) {
  console.error(`numeric boundary: no TS/TSX files under ${roots.join(", ")}`);
  process.exit(EXIT_USAGE);
}

const violations = files.flatMap(scanFile);
if (violations.length > 0) {
  for (const violation of violations) {
    console.error(`${violation.file}:${violation.line}  [${violation.rule}] ${violation.detail}`);
  }
  console.error(`\nnumeric boundary: ${violations.length} violation${violations.length === 1 ? "" : "s"} in ${files.length} files`);
  process.exit(EXIT_VIOLATION);
}

console.log(`numeric boundary ok · ${files.length} TS/TSX files · every amount_usdc read is ::text and not a float`);

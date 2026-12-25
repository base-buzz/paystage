#!/usr/bin/env node
/**
 * The integer boundary for `amount_usdc`, enforced (#1106).
 *
 * `public.events.amount_usdc` is `numeric(18,6)`. PostgREST turns an uncast `numeric` into a JSON
 * number, and the statement, accrual, roll-up and board paths all decode the same column. The
 * statement path selects `amount_usdc::text` and parses it with `decimalToMinor`/`BigInt`; the board
 * and the attribution table go through `asAmount`. This guard keeps that boundary from splitting
 * again:
 *
 *  1. **A float coercion on the column.** `Number(row.amount_usdc)`, `parseFloat(amount_usdc)` and
 *     the same calls on a variable assigned from the column. `lib/numeric.ts` is the decoder; a
 *     direct coercion here loses precision (and turns an unreadable value into `NaN`, which renders
 *     as an empty cell) instead of refusing it.
 *  2. **A select that omits `::text`.** Any PostgREST select list (`select=...` or `.select("...")`)
 *     naming `amount_usdc` without the `::text` cast. The cast is what keeps the exact decimal
 *     string; the constant `asAmount`/`decimalToMinor` call is useless if the query already rounded
 *     the value on the wire.
 *
 * The scan covers `apps/console/src/**\/*.{ts,tsx}` and `scripts/**\/*.mjs`. It is syntactic: it
 * follows identifiers assigned from the column within a file, and it does not prove every value
 * reached a decoder. That is enough to fail the two shapes the row names.
 *
 *   node scripts/check-numeric-boundary.mjs                 # exit 0 clean · 10 a violation
 *   node scripts/check-numeric-boundary.mjs --scan <path>   # a file or directory, for fixtures
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COLUMN = "amount_usdc";
const DECODERS = new Set(["asAmount", "decimalToMinor", "BigInt"]);
const COERCERS = new Set(["Number", "parseFloat", "parseInt"]);
const DEFAULT_ROOTS = [
  { path: join(ROOT, "apps/console/src"), exts: [".ts", ".tsx"] },
  { path: join(ROOT, "scripts"), exts: [".mjs"] },
];
const SCAN_EXTS = new Set([".ts", ".tsx", ".mjs"]);
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", ".git"]);

function scriptKind(file) {
  const ext = extname(file);
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".ts") return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

function shownPath(file) {
  const rel = relative(ROOT, file);
  return rel.startsWith("..") ? file : rel.split("\\").join("/");
}

function isStringLike(node) {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function unwrap(node) {
  let current = node;
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

/** Local `const COLUMNS = [...] as const` strings, so a `select=${COLUMNS.join(",")}` can be read. */
function stringArrays(sourceFile) {
  const arrays = new Map();
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrap(node.initializer);
      if (init && ts.isArrayLiteralExpression(init)) {
        const values = [];
        let literals = true;
        for (const element of init.elements) {
          if (isStringLike(element)) values.push(element.text);
          else {
            literals = false;
            break;
          }
        }
        if (literals) arrays.set(node.name.text, values);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return arrays;
}

function isPlus(node) {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
}

/**
 * Text of a string expression, or `null` when the node is not a string expression.
 * Unknown pieces become a NUL placeholder so a column after them is still seen.
 */
function textOf(node, arrays) {
  if (isStringLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) out += expressionText(span.expression, arrays) + span.literal.text;
    return out;
  }
  if (isPlus(node)) return expressionText(node.left, arrays) + expressionText(node.right, arrays);
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    return textOf(node.expression, arrays);
  }
  return null;
}

function expressionText(node, arrays) {
  const text = textOf(node, arrays);
  if (text !== null) return text;
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "join" &&
    ts.isIdentifier(node.expression.expression) &&
    arrays.has(node.expression.expression.text)
  ) {
    const argument = node.arguments[0];
    const separator = argument && isStringLike(argument) ? argument.text : ",";
    return arrays.get(node.expression.expression.text).join(separator);
  }
  return "\u0000";
}

/** True when a node has `amount_usdc` in value position, unless a decoder call wraps it. */
function readsColumn(root, tainted) {
  let hit = false;
  function visit(node) {
    if (hit) return;
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && DECODERS.has(callee.text)) return;
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text === COLUMN) {
      hit = true;
      return;
    }
    if (
      ts.isElementAccessExpression(node) &&
      node.argumentExpression &&
      isStringLike(node.argumentExpression) &&
      node.argumentExpression.text === COLUMN
    ) {
      hit = true;
      return;
    }
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === COLUMN) {
      hit = true;
      return;
    }
    if (ts.isIdentifier(node) && (node.text === COLUMN || tainted.has(node.text)) && isValueIdentifier(node)) {
      hit = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(root);
  return hit;
}

/** Identifiers that are names, not value references: a property key is not a read of the column. */
function isValueIdentifier(node) {
  const parent = node.parent;
  if (!parent) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (
    (ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  if (ts.isVariableDeclaration(parent) && parent.name === node) return false;
  if (ts.isParameter(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return false;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isExportSpecifier(parent)
  ) {
    return false;
  }
  if (ts.isQualifiedName(parent)) return false;
  if (
    ts.isInterfaceDeclaration(parent) ||
    ts.isTypeAliasDeclaration(parent) ||
    ts.isTypeParameterDeclaration(parent)
  ) {
    return false;
  }
  return true;
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

/** Every `amount_usdc` in a select list that is not immediately cast `::text`. */
function missingTextCasts(selectList) {
  const missing = [];
  const pattern = /\bamount_usdc\b/g;
  let match;
  while ((match = pattern.exec(selectList)) !== null) {
    const tail = selectList.slice(match.index + match[0].length);
    if (!/^\s*::text\b/.test(tail)) missing.push(match[0]);
  }
  return missing;
}

function isSelectRoot(node) {
  if (ts.isBinaryExpression(node)) return isPlus(node) && !isPlus(node.parent);
  if (ts.isTemplateExpression(node)) return !isPlus(node.parent);
  if (isStringLike(node)) {
    const parent = node.parent;
    return !(parent && (isPlus(parent) || ts.isTemplateSpan(parent)));
  }
  return false;
}

function isSelectArgument(node) {
  const parent = node.parent;
  if (!parent || !ts.isCallExpression(parent)) return false;
  if (!parent.arguments.includes(node)) return false;
  const callee = parent.expression;
  return ts.isPropertyAccessExpression(callee) && callee.name.text === "select";
}

/** Return every violation in one source string. Exported so the guard has its own fixtures. */
export function scanSource(source, file) {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const violations = [];
  const seen = new Set();
  const arrays = stringArrays(sourceFile);

  const add = (node, rule, message) => {
    const line = lineOf(sourceFile, node);
    const key = `${rule}:${line}:${node.getStart(sourceFile)}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ file: shownPath(file), line, rule, message });
  };

  const checkSelectText = (text, node) => {
    const report = (missing) => {
      if (missing.length === 0) return;
      add(
        node,
        "missing-text-cast",
        "amount_usdc is selected without ::text; PostgREST would decode the numeric as a JSON float",
      );
    };
    let from = 0;
    for (;;) {
      const at = text.indexOf("select=", from);
      if (at === -1) break;
      let segment = text.slice(at + "select=".length);
      const amp = segment.indexOf("&");
      if (amp !== -1) segment = segment.slice(0, amp);
      report(missingTextCasts(segment));
      from = at + "select=".length;
    }
  };

  // Identifiers assigned from the column without a decoder are still the column.
  const declarations = [];
  function collectBindings(node) {
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
      const property = node.propertyName && ts.isIdentifier(node.propertyName) ? node.propertyName.text : undefined;
      if (property === COLUMN || (property === undefined && node.name.text === COLUMN)) {
        tainted.add(node.name.text);
      }
    }
    ts.forEachChild(node, collectBindings);
  }
  const tainted = new Set();
  function collect(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name)) declarations.push({ name: node.name.text, init: node.initializer });
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      declarations.push({ name: node.left.text, init: node.right });
    }
    ts.forEachChild(node, collect);
  }
  collect(sourceFile);
  collectBindings(sourceFile);
  let changed = true;
  while (changed) {
    changed = false;
    for (const declaration of declarations) {
      if (tainted.has(declaration.name)) continue;
      if (readsColumn(declaration.init, tainted)) {
        tainted.add(declaration.name);
        changed = true;
      }
    }
  }

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && COERCERS.has(callee.text)) {
        for (const argument of node.arguments) {
          if (readsColumn(argument, tainted)) {
            add(
              node,
              "amount-coercion",
              `${callee.text}(...) coerces amount_usdc; select it ::text and decode with asAmount/decimalToMinor/BigInt`,
            );
            break;
          }
        }
      }
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "select") {
        const argument = node.arguments[0];
        if (argument) {
          const text = textOf(argument, arrays);
          if (text !== null) {
            const missing = missingTextCasts(text);
            if (missing.length > 0) {
              add(
                argument,
                "missing-text-cast",
                "amount_usdc is selected without ::text; PostgREST would decode the numeric as a JSON float",
              );
            }
          }
        }
      }
    }
    if (isSelectRoot(node)) {
      const text = textOf(node, arrays);
      if (text !== null && text.includes("select=")) checkSelectText(text, node);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  return violations.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

function walk(path, exts, out) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(join(path, entry.name), exts, out);
    } else if (exts.has(extname(entry.name))) {
      out.push(join(path, entry.name));
    }
  }
  return out;
}

/** Scan a list of files/directories and return every violation. */
export function scanPaths(paths) {
  const files = [];
  for (const target of paths) walk(resolve(target), SCAN_EXTS, files);
  const violations = [];
  for (const file of files) {
    violations.push(...scanSource(readFileSync(file, "utf8"), file));
  }
  return violations;
}

/** The default scan: the console source and the repo's scripts. */
export function scanTree() {
  const files = [];
  for (const root of DEFAULT_ROOTS) walk(root.path, new Set(root.exts), files);
  const violations = [];
  for (const file of files) {
    violations.push(...scanSource(readFileSync(file, "utf8"), file));
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const targets = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--scan") {
      const value = args[index + 1];
      if (!value) {
        console.error("check-numeric-boundary: --scan needs a file or directory");
        process.exit(2);
      }
      targets.push(value);
      index += 1;
    } else if (arg.startsWith("--scan=")) {
      targets.push(arg.slice("--scan=".length));
    } else {
      console.error(`check-numeric-boundary: unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  const violations = targets.length > 0 ? scanPaths(targets) : scanTree();
  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(`${violation.file}:${violation.line}  ${violation.rule}  ${violation.message}`);
    }
    console.error(
      `\ncheck-numeric-boundary: ${violations.length} violation(s) — amount_usdc is selected ::text and decoded exactly`,
    );
    process.exit(10);
  }
  console.log(
    targets.length > 0
      ? `check-numeric-boundary: clean — ${targets.length} scanned path(s)`
      : "check-numeric-boundary: clean — every amount_usdc select is ::text and every decode goes through the integer/numeric decoder",
  );
}

#!/usr/bin/env node
/**
 * Derive the tool facts the `/.well-known/x402` instructions state (#1015).
 *
 * The document used to say `/mcp` "exposes nine read-only tools" while `TOOL_NAMES` held ten and one
 * of them (`request_testnet_funds`) is registered with `readOnlyHint: false`. The count and the
 * writer are facts about the registrations, so they are read from the registrations here and written
 * to `apps/hosted/src/generated/x402-tool-facts.generated.json`. The builder imports that file and
 * `apps/hosted/tests/x402-discovery.test.ts` re-derives it from `@paystage/mcp/tools`, so a new tool
 * or a changed annotation makes the test red instead of leaving a typed sentence behind.
 *
 * The source is `packages/mcp/src/tools.ts` itself, parsed with the TypeScript compiler API: the same
 * `TOOL_NAMES` array and the same `target.registerTool(...)` configs the Worker registers. Reading
 * the source (rather than the built `dist`) lets the check run before `npm run build` in the fast
 * pass, and needs no generated build output in a clean checkout.
 *
 *   node scripts/gen-x402-tool-facts.mjs          # write
 *   node scripts/gen-x402-tool-facts.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 drift, no names, a missing/extra registration or no writer · 2 the
 * source or the TypeScript module is unreadable.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "packages/mcp/src/tools.ts");
const OUT = join(ROOT, "apps/hosted/src/generated/x402-tool-facts.generated.json");
const CHECK = process.argv.includes("--check");

function fail(message, code = 1) {
  console.error(`x402-tool-facts: ${message}`);
  process.exit(code);
}

if (!existsSync(SOURCE)) {
  fail(`no tools source at packages/mcp/src/tools.ts — the facts have no source`, 2);
}

let source;
try {
  source = readFileSync(SOURCE, "utf8");
} catch (error) {
  fail(`unreadable packages/mcp/src/tools.ts — ${error instanceof Error ? error.message : String(error)}`, 2);
}

let sourceFile;
try {
  sourceFile = ts.createSourceFile(SOURCE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
} catch (error) {
  fail(`cannot parse packages/mcp/src/tools.ts — ${error instanceof Error ? error.message : String(error)}`, 2);
}

/** Unwrap `as const`, `satisfies`, and parentheses to reach the literal expression. */
function unwrap(node) {
  let current = node;
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

/** The `readOnlyHint` literal on an `annotations: { ... }` property, when it is written out. */
function readOnlyHintOf(config) {
  if (!config || !ts.isObjectLiteralExpression(config)) return undefined;
  const annotationsProperty = config.properties.find(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "annotations",
  );
  if (!annotationsProperty) return undefined;
  const annotations = annotationsProperty.initializer;
  if (!ts.isObjectLiteralExpression(annotations)) return undefined;
  const hint = annotations.properties.find(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "readOnlyHint",
  );
  if (!hint) return undefined;
  const value = unwrap(hint.initializer);
  if (value && value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value && value.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

let toolNames = null;
const registrations = new Map();
const duplicates = [];

function visit(node) {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    node.name.text === "TOOL_NAMES"
  ) {
    const initializer = unwrap(node.initializer);
    if (initializer && ts.isArrayLiteralExpression(initializer)) {
      toolNames = [];
      for (const element of initializer.elements) {
        if (!ts.isStringLiteral(element)) {
          fail(`TOOL_NAMES contains a non-string entry — it must be a string-literal list`);
        }
        toolNames.push(element.text);
      }
    }
  }

  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "registerTool"
  ) {
    const [nameArgument, configArgument] = node.arguments;
    if (nameArgument && ts.isStringLiteral(nameArgument)) {
      const name = nameArgument.text;
      if (registrations.has(name)) duplicates.push(name);
      registrations.set(name, readOnlyHintOf(configArgument));
    }
  }

  ts.forEachChild(node, visit);
}

visit(sourceFile);

if (duplicates.length > 0) {
  fail(`registerTool registers the same name more than once: ${[...new Set(duplicates)].join(", ")}`);
}
if (!toolNames || toolNames.length === 0) {
  fail(`TOOL_NAMES is missing or empty in packages/mcp/src/tools.ts`);
}
for (const name of toolNames) {
  if (!registrations.has(name)) {
    fail(`TOOL_NAMES names "${name}" but its registerTool call was not found`);
  }
}
for (const name of registrations.keys()) {
  if (!toolNames.includes(name)) {
    fail(`registerTool registers "${name}" outside TOOL_NAMES`);
  }
}

const writerTools = toolNames.filter((name) => registrations.get(name) === false);
if (writerTools.length === 0) {
  fail(
    `no tool is registered readOnlyHint: false — refusing to claim every tool is read-only`,
  );
}

const document = {
  schema: "paystage-x402-tool-facts/v1",
  toolCount: toolNames.length,
  writerTools,
};
const serialised = `${JSON.stringify(document, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) {
    fail(`no generated file at ${OUT} — run node scripts/gen-x402-tool-facts.mjs`);
  }
  if (readFileSync(OUT, "utf8") !== serialised) {
    fail(
      `the generated facts drifted from packages/mcp/src/tools.ts — regenerate them\n  node scripts/gen-x402-tool-facts.mjs`,
    );
  }
  console.log(
    `x402-tool-facts: ${document.toolCount} tool(s), writer(s) ${document.writerTools.join(", ")} — in step with the registrations`,
  );
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, serialised);
console.log(
  `x402-tool-facts: wrote ${document.toolCount} tool(s), writer(s) ${document.writerTools.join(", ")} to ${OUT}`,
);

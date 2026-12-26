#!/usr/bin/env node
/**
 * #1304 — every published count names its unit in the same sentence.
 *
 * The defect: "51,046 sellers" was a resource count, the census's `providers` is a host count, and the
 * directory counted hosts while the market series counted providers. A reader cannot tell a count of
 * advertised endpoints from a count of hostnames or a count of distinct payees without the unit.
 *
 * This check extracts the copy a reader sees from the public surfaces (board, directory, method pages,
 * market series, glossary) with the TypeScript AST — JSX text, string literals and template literals,
 * with count-shaped interpolations emitted as a count token — and runs the same pure scanner its
 * negative-test fixtures use.
 *
 * Fails when:
 *   1. a sentence with a count has no unit word (a count without a unit);
 *   2. "sellers" is used for a resource count;
 *   3. the directory says "hosts" for a count instead of "hostnames";
 *   4. the market series says "providers" for a count without naming hostname in the same sentence.
 *
 *   node scripts/check-count-unit.mjs
 *
 * Exit 0 every public count names its unit · 1 a count lacks or misnames its unit · 2 unreadable input.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { formatViolation, scanCountUnits } from "./lib/count-unit.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The committed resource-unit counts. A sentence that calls one of these values "sellers" fails even if
 * the word "resources" is absent, which is the original "51,046 sellers" defect.
 */
function readResourceCountValues() {
  const values = new Set(["51046"]);
  try {
    const snapshot = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/host-coverage.generated.json"), "utf8"));
    for (const source of snapshot.sources ?? []) {
      for (const count of source.counts ?? []) {
        if (/resources?|services?|endpoints?|routes?|origins?/i.test(String(count.unit ?? ""))) {
          values.add(String(count.value));
        }
      }
    }
  } catch {
    // The snapshot contract is checked elsewhere; this guard still holds the original subject count.
  }
  return values;
}
const RESOURCE_COUNT_VALUES = readResourceCountValues();

/** The public copy surfaces the lane names. Options enable the two unit-rename rules. */
const SURFACES = [
  { path: "apps/console/src/app/board-site", directory: true },
  { path: "apps/console/src/app/board", directory: true },
  { path: "apps/console/src/app/directory", directory: true, requireHostnameForHosts: true },
  { path: "apps/console/src/lib/directory.ts", requireHostnameForHosts: true },
  { path: "apps/console/src/components/DirectoryTable.tsx", requireHostnameForHosts: true },
  { path: "apps/console/src/app/price-index/page.tsx", requireHostnameForProviders: true },
  { path: "apps/console/src/components/MarketObservatoryPanel.tsx", requireHostnameForProviders: true },
  { path: "apps/console/src/components/MarketSupplyPanel.tsx", requireHostnameForProviders: true },
  { path: "apps/console/src/components/MarketMovementPanel.tsx", requireHostnameForProviders: true },
  { path: "apps/console/src/components/TailPopulationsPanel.tsx", requireHostnameForProviders: true },
  { path: "apps/console/src/lib/market-rankings.ts", requireHostnameForProviders: true },
  { path: "apps/console/src/lib/tail-populations.ts", requireHostnameForProviders: true },
  { path: "apps/console/src/components/board-site", directory: true },
  { path: "apps/console/src/lib/board-model.ts" },
  { path: "apps/console/src/lib/payee-map.ts" },
  { path: "apps/console/src/lib/listings.ts" },
  { path: "apps/console/src/lib/market-series.ts" },
  { path: "apps/console/src/lib/market-payees.ts" },
  { path: "apps/console/src/lib/host-coverage.ts" },
  { path: "apps/console/src/app/glossary/page.tsx" },
  { path: "docs/glossary.md", markdown: true },
];

for (const surface of SURFACES) surface.path = join(ROOT, surface.path);

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if ([".ts", ".tsx", ".md"].includes(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

const COUNTISH =
  /\b(?:count|counts|formatCount|formatHostCoverageCount|number|total|totals|resources|hosts|hostnames|payees|providers|sellers|rows|items|accepts|endpoints|services|origins|routes|captures|days|settlements|wallets|buyers|payers|addresses|operators|records|pages|sources|chains|networks|length|withDemand|withoutDemand|censusRows|notAnswered|probedSellers|sellersWithSettlements|populationValueLabel|unmatched|excluded|listings|members|entries|points|lines|files|schemas|packages|tools)\b/i;

const NON_COUNT =
  /\b(?:formatUsd|formatUtc|formatAgo|formatDuration|formatCountdown|formatLongCountdown|formatPrice|formatBytes|money|priceLabel|usdLabel|Date|Math\.random|Date\.now|toFixed|slice|substring|padStart|width|height|fontSize|maxWidth|minWidth|margin|padding|gap|borderRadius|opacity|lineHeight|probePopulationLabel|probePopulationSentence|coverageHeadline|sourceUnitsSentence|sourceSummary|attributionSentence|sellerCountSentence|tabLabel|marketTabLabel|probeTabLabel|priceDate|seriesPriceDate|formatPriceWithSettlement|formatShare|formatUsdWhole)\b/i;

const CODE_STRING = /max-age|rgba?\(|\d+px\b|solid|repeat\(|minmax\(|^https?:\/\//i;

function isCountIdentifierName(name) {
  if (!name || NON_COUNT.test(name)) return false;
  return COUNTISH.test(name);
}

function isCountExpressionNode(node) {
  if (!node) return false;
  if (ts.isParenthesizedExpression(node)) return isCountExpressionNode(node.expression);
  if (ts.isNumericLiteral(node)) return true;
  if (ts.isIdentifier(node)) return isCountIdentifierName(node.text);
  if (ts.isPropertyAccessExpression(node)) {
    if (isCountIdentifierName(node.name.text)) return true;
    return isCountExpressionNode(node.expression) && /^(?:toLocaleString|toFixed)$/.test(node.name.text);
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isIdentifier(callee)) return isCountIdentifierName(callee.text);
    if (ts.isPropertyAccessExpression(callee)) {
      if (callee.name.text === "toLocaleString") return isCountExpressionNode(callee.expression);
      return isCountIdentifierName(callee.name.text);
    }
    return false;
  }
  return false;
}

function flattenStringExpression(node, sourceFile) {
  if (!node) return null;
  if (ts.isParenthesizedExpression(node)) return flattenStringExpression(node.expression, sourceFile);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return flattenTemplate(node, sourceFile);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = flattenStringExpression(node.left, sourceFile);
    const right = flattenStringExpression(node.right, sourceFile);
    if (left === null || right === null) return null;
    return left + right;
  }
  return null;
}

function collectStringConstants(sourceFile) {
  const strings = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = flattenStringExpression(node.initializer, sourceFile);
      if (value !== null) strings.set(node.name.text, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return strings;
}

let constStrings = new Map();

function expressionText(node, sourceFile) {
  if (!node) return "";
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return flattenTemplate(node, sourceFile);
  if (ts.isIdentifier(node) && constStrings.has(node.text)) return constStrings.get(node.text);
  if (ts.isPropertyAccessExpression(node) && node.name.text === "unit") return " unit ";
  if (ts.isNumericLiteral(node)) return " @N@ ";
  if (ts.isConditionalExpression(node) || ts.isBinaryExpression(node) || ts.isJsxElement(node) || ts.isJsxFragment(node)) return " ";
  return isCountExpressionNode(node) ? " @N@ " : " ";
}

function flattenTemplate(node, sourceFile) {
  let out = node.head.text;
  for (const span of node.templateSpans) {
    out += expressionText(span.expression, sourceFile) + span.literal.text;
  }
  return out;
}

const SKIP_JSX_TAGS = new Set([
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "code", "pre", "script", "style", "svg", "path", "circle", "rect", "line", "polyline", "g", "figure", "form", "input", "textarea", "option", "select", "button", "main", "section", "header", "footer", "nav", "article", "aside", "ul", "ol", "dl", "div",
]);
/** Elements whose flattened copy is one readable sentence/block; layout containers are split into these. */
const COPY_TAGS = new Set(["p", "li", "dd", "dt", "h1", "h2", "h3", "h4", "caption", "figcaption", "summary", "strong", "em", "small", "label", "a", "blockquote"]);

function tagName(node) {
  if (!node.tagName) return "";
  return node.tagName.getText().toLowerCase().split(".")[0];
}

function flattenChildren(children, sourceFile) {
  let out = "";
  for (const child of children ?? []) {
    if (ts.isJsxText(child)) out += child.text;
    else if (ts.isJsxExpression(child)) out += expressionText(child.expression, sourceFile);
    else if (ts.isJsxElement(child)) out += flattenChildren(child.children, sourceFile);
    else if (ts.isJsxFragment(child)) out += flattenChildren(child.children, sourceFile);
    else if (ts.isJsxSelfClosingElement(child)) out += " ";
  }
  return out;
}

function scanTsFile(file, surface, violations) {
  const text = readFileSync(file, "utf8");
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = file.replace(`${ROOT}/`, "");
  constStrings = collectStringConstants(sourceFile);
  const opts = {
    file: rel,
    requireHostnameForHosts: Boolean(surface.requireHostnameForHosts),
    requireHostnameForProviders: Boolean(surface.requireHostnameForProviders),
    resourceCountValues: RESOURCE_COUNT_VALUES,
  };
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const seen = new Set();
  const report = (copy, node) => {
    if (!/[\p{L}]/u.test(copy)) return;
    const line = lineOf(node);
    for (const violation of scanCountUnits(copy, { ...opts, line })) {
      const key = `${violation.file}|${violation.rule}|${violation.phrase}`;
      if (seen.has(key)) continue;
      seen.add(key);
      violations.push(violation);
    }
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      (ts.isStringLiteral(node.left) || ts.isTemplateExpression(node.left) || ts.isBinaryExpression(node.left))
    ) {
      const value = flattenStringExpression(node, sourceFile);
      if (value !== null) {
        if (!CODE_STRING.test(value)) report(value, node);
        return;
      }
    }
    if (ts.isJsxElement(node)) {
      const tag = tagName(node);
      if (COPY_TAGS.has(tag)) {
        const copy = flattenChildren(node.children, sourceFile);
        const stripped = copy.replace(/@N@/g, "").replace(/[\s·,;:()\-–—.]/g, "");
        if (stripped !== "") report(copy, node);
      }
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)) return;
      if (!CODE_STRING.test(node.text)) report(node.text, node);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const value = flattenTemplate(node, sourceFile);
      if (!CODE_STRING.test(value)) report(value, node);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function scanMarkdownFile(file, surface, violations) {
  const rel = file.replace(`${ROOT}/`, "");
  const raw = readFileSync(file, "utf8");
  const cleaned = raw.replace(/```[\s\S]*?```/g, "\n\n").replace(/`[^`]*`/g, " ");
  const paragraphs = cleaned.split(/\n\s*\n/);
  paragraphs.forEach((paragraph, index) => {
    for (const violation of scanCountUnits(paragraph, {
      file: rel,
      line: index + 1,
      requireHostnameForHosts: Boolean(surface.requireHostnameForHosts),
      requireHostnameForProviders: Boolean(surface.requireHostnameForProviders),
      resourceCountValues: RESOURCE_COUNT_VALUES,
    })) {
      violations.push(violation);
    }
  });
}

const violations = [];
const scannedFiles = new Set();
for (const surface of SURFACES) {
  for (const file of walk(surface.path)) {
    if (/\.tsx?$/.test(file) && /(?:^|\/)(?:robots\.txt|sitemap\.xml|\.well-known)\//.test(file)) continue;
    if (/\/route\.ts$/.test(file) && !/\/llms\.txt\/route\.ts$/.test(file)) continue;
    const key = `${file}\u0000${Boolean(surface.requireHostnameForHosts)}\u0000${Boolean(surface.requireHostnameForProviders)}`;
    if (scannedFiles.has(key)) continue;
    scannedFiles.add(key);
    if (file.endsWith(".md")) scanMarkdownFile(file, surface, violations);
    else scanTsFile(file, surface, violations);
  }
}

if (violations.length > 0) {
  console.error(`count-unit: ${violations.length} count(s) without a named unit or with the wrong unit`);
  for (const violation of violations.slice(0, 80)) console.error(`  ${formatViolation(violation)}`);
  if (violations.length > 80) console.error(`  … and ${violations.length - 80} more`);
  process.exit(1);
}

console.log(`count-unit: ${scannedFiles.size} public copy surface(s), every count names its unit; no resource count called sellers`);

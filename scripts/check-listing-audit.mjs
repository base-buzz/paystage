#!/usr/bin/env node
/**
 * Keeps the listing audit honest when the package moves.
 *
 * The audit (docs/state/listing-audit-2026-12-10.md) records what each third-party listing says
 * and what our package actually is. The listing side can only be re-read by a human; the package
 * side can go stale silently — a version bump or a new tool makes every "match" in the audit a
 * claim about a package that no longer exists.
 *
 * This check parses the machine-readable expectation block in the audit and compares it with:
 *   - packages/mcp/package.json           (name + version)
 *   - packages/mcp/src/tools.ts TOOL_NAMES (tool count)
 *
 * It does NOT touch the network. A red result means "re-read the listings and update the audit",
 * not "the listings changed".
 *
 *   node scripts/check-listing-audit.mjs
 *   node scripts/check-listing-audit.mjs --audit docs/state/listing-audit-2026-12-10.md
 *
 * Exit 0 pass · 1 drift (stale audit) · 2 audit missing/unreadable/malformed
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function argValue(flag) {
  const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = process.argv.indexOf(flag);
  if (i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  return null;
}

const AUDIT = (() => {
  const given = argValue("--audit");
  if (!given) return join(ROOT, "docs/state/listing-audit-2026-12-10.md");
  return isAbsolute(given) ? given : resolve(process.cwd(), given);
})();

function die(code, lines) {
  for (const line of lines) console.error(line);
  process.exit(code);
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    die(2, [`listing-audit: cannot read ${label} at ${path}: ${err.message}`]);
  }
}

function countTools(file, exportName) {
  let src;
  try {
    src = readFileSync(file, "utf8");
  } catch (err) {
    die(2, [`listing-audit: cannot read tool registry at ${file}: ${err.message}`]);
  }
  const start = src.indexOf(`export const ${exportName}`);
  if (start === -1) die(2, [`listing-audit: ${file} has no "export const ${exportName}"`]);
  const end = src.indexOf("] as const", start);
  if (end === -1) die(2, [`listing-audit: ${file} has no "] as const" after ${exportName}`]);
  const names = [...src.slice(start, end).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (names.length === 0) die(2, [`listing-audit: counted 0 tools in ${file} — the parse is wrong, not the package`]);
  if (new Set(names).size !== names.length) die(2, [`listing-audit: duplicate tool names in ${file}`]);
  return names;
}

if (!existsSync(AUDIT)) {
  die(2, [`listing-audit: audit not found at ${AUDIT}`, "  pass --audit <path> if it moved"]);
}

const auditText = (() => {
  try {
    return readFileSync(AUDIT, "utf8");
  } catch (err) {
    die(2, [`listing-audit: cannot read audit at ${AUDIT}: ${err.message}`]);
  }
})();

const block = auditText.match(/<!--\s*listing-audit:expected\s*([\s\S]*?)-->/);
if (!block) die(2, [`listing-audit: ${AUDIT} has no <!-- listing-audit:expected … --> block`]);

let expected;
try {
  expected = JSON.parse(block[1]);
} catch (err) {
  die(2, [`listing-audit: expected block is not valid JSON: ${err.message}`]);
}

for (const key of ["package", "version", "toolCount", "toolsFile", "toolsExport"]) {
  if (expected[key] === undefined) die(2, [`listing-audit: expected block is missing "${key}"`]);
}
if (typeof expected.toolCount !== "number" || !Number.isInteger(expected.toolCount)) {
  die(2, [`listing-audit: expected.toolCount must be an integer, got ${JSON.stringify(expected.toolCount)}`]);
}

const pkg = readJson(join(ROOT, "packages/mcp/package.json"), "packages/mcp/package.json");
const tools = countTools(join(ROOT, expected.toolsFile), expected.toolsExport);

const problems = [];
if (pkg.name !== expected.package) {
  problems.push(`audit expects package ${expected.package}, packages/mcp/package.json is ${pkg.name}`);
}
if (pkg.version !== expected.version) {
  problems.push(`audit expects version ${expected.version}, package is ${pkg.version}`);
}
if (tools.length !== expected.toolCount) {
  problems.push(`audit expects ${expected.toolCount} tools, ${expected.toolsExport} has ${tools.length} (${expected.toolsFile})`);
}

// The audit must still be an audit: both listings named, and the ownership section present.
// This is a shape check, not a re-read of the web pages.
for (const needle of ["mcp.so", "mcp.directory", "What changes, and who changes it"]) {
  if (!auditText.toLowerCase().includes(needle.toLowerCase())) {
    problems.push(`audit no longer mentions "${needle}"`);
  }
}

if (problems.length > 0) {
  console.error(`listing-audit: STALE — ${AUDIT}`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error("");
  console.error("  The package moved. Re-read both listings, update the expected values and the");
  console.error("  comparison table in the audit, then re-run this check.");
  process.exit(1);
}

console.log(
  `listing-audit: OK — audit expects ${expected.package}@${expected.version} with ${expected.toolCount} tools; ` +
    `package and ${expected.toolsExport} agree (${expected.toolsFile}).`,
);
process.exit(0);

#!/usr/bin/env node
/**
 * `paystage.xyz/mcp` must describe the package we actually publish.
 *
 * The page exists because two different things are called `/mcp`: this page on the
 * apex, and the JSON-RPC transport at `api.paystage.xyz/mcp`. It is the page a human
 * or a crawler lands on, so a version, a transport, an install command or a tool list
 * that is one release behind is a public statement that is false — and a count with no
 * names is a directory listing that cannot be checked by the reader.
 *
 * Everything the page renders comes from one generated artefact:
 * `apps/console/src/lib/mcp-page.generated.json`, written by `scripts/gen-mcp-page.mjs`
 * from `packages/mcp/package.json` and `TOOL_NAMES` in `packages/mcp/src/tools.ts`.
 * This check re-derives those facts and compares, then asserts the page still renders
 * the count **and** the names from that artefact rather than typing them.
 *
 *   node scripts/check-mcp-page.mjs
 *
 * Exit 0 page matches the package and the registry · 1 it does not · 2 unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MCP_PAGE_ARTEFACT,
  deriveInstallConfig,
  deriveMcpPage,
  readMcpPackage,
  readToolNames,
} from "./lib/install-config.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = "apps/console/src/app/mcp/page.tsx";
const VIEW = "apps/console/src/lib/mcp-page.ts";

const problems = [];
const ok = [];
const fail = (message) => problems.push(message);

/** Read a required file, or record why the check cannot answer and exit 2. */
function required(file) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    console.error(`  MISSING ${file}`);
    console.error(`check-mcp-page: cannot answer without ${file}`);
    process.exit(2);
  }
  return readFileSync(path, "utf8");
}

// —— the package facts the page must agree with ——————————————————————————————
const pkg = readMcpPackage(join(ROOT, "packages", "mcp"));
const install = deriveInstallConfig(pkg);
let tools;
try {
  tools = readToolNames(join(ROOT, "packages", "mcp"));
} catch (error) {
  console.error(`  FAIL ${String(error).slice(0, 160)}`);
  console.error("check-mcp-page: 1 problem(s)");
  process.exit(2);
}
const expected = deriveMcpPage(install, tools, pkg);

// —— the generated artefact the page imports ————————————————————————————————
let artefact;
try {
  artefact = JSON.parse(required(MCP_PAGE_ARTEFACT));
} catch (error) {
  console.error(`  FAIL ${MCP_PAGE_ARTEFACT} is not valid JSON — ${String(error).slice(0, 120)}`);
  console.error("check-mcp-page: 1 problem(s)");
  process.exit(1);
}

for (const field of ["package", "version", "transport", "installCommand", "bin", "nodeEngine", "toolCount"]) {
  if (artefact[field] !== expected[field]) {
    fail(`${MCP_PAGE_ARTEFACT} ${field} is ${JSON.stringify(artefact[field])}, package says ${JSON.stringify(expected[field])}`);
  }
}
if (!Array.isArray(artefact.tools)) {
  fail(`${MCP_PAGE_ARTEFACT} tools is not an array`);
} else {
  const recorded = [...artefact.tools].sort().join(",");
  const registered = [...expected.tools].sort().join(",");
  if (recorded !== registered) {
    const missing = expected.tools.filter((t) => !artefact.tools.includes(t));
    const extra = artefact.tools.filter((t) => !expected.tools.includes(t));
    fail(
      `${MCP_PAGE_ARTEFACT} tools do not match TOOL_NAMES` +
        (missing.length ? ` — missing ${missing.join(", ")}` : "") +
        (extra.length ? ` — extra ${extra.join(", ")}` : ""),
    );
  }
  if (artefact.toolCount !== expected.tools.length) {
    fail(
      `${MCP_PAGE_ARTEFACT} toolCount is ${artefact.toolCount}, TOOL_NAMES has ${expected.tools.length}`,
    );
  }
}
if (problems.length === 0) {
  ok.push(
    `${artefact.package}@${artefact.version} ${artefact.transport} — ${artefact.toolCount} tools, all names present`,
  );
  ok.push(`install command "${artefact.installCommand}" is derived from package.json`);
}

// —— the view module and the page must render the artefact, not type it ——————
const view = required(VIEW);
const page = required(PAGE);

if (!new RegExp(`from ["']@/lib/mcp-page["']`).test(page)) {
  fail(`${PAGE}: does not import MCP_PAGE from @/lib/mcp-page`);
}
if (!/mcp-page\.generated\.json/.test(view)) {
  fail(`${VIEW}: does not import ${MCP_PAGE_ARTEFACT}`);
}
if (!/MCP_PAGE\.tools\.length/.test(page)) {
  fail(`${PAGE}: does not render MCP_PAGE.tools.length — the count is not derived`);
}
if (!/MCP_PAGE\.tools\.map\s*\(/.test(page)) {
  fail(`${PAGE}: does not render the tool names — a count without the names is not checkable by a reader`);
}
// The one fact that is not in the package: this page is not the transport endpoint.
if (!/api\.paystage\.xyz\/mcp/.test(page)) {
  fail(`${PAGE}: does not say that api.paystage.xyz/mcp is the transport endpoint (the confusion this page exists to stop)`);
}

/**
 * A version, package name or tool name typed into the page is a second source that
 * nobody bumps. Strip comments first — this file's comments may name both hosts —
 * then look for facts the page must import instead.
 */
const copy = page
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
  .replace(/(?<!:)\/\/[^\n]*/g, "");

const versionLiteral = /\b\d+\.\d+\.\d+\b/.exec(copy)?.[0];
if (versionLiteral) {
  fail(`${PAGE}: contains the typed version ${versionLiteral} — render MCP_PAGE.version instead`);
}
if (copy.includes("@paystage/mcp")) {
  fail(`${PAGE}: contains the typed package name @paystage/mcp — render MCP_PAGE.package instead`);
}
const typedCount = /\b\d+\s+tools?\b/.exec(copy)?.[0];
if (typedCount) {
  fail(`${PAGE}: contains the typed count "${typedCount}" — render MCP_PAGE.tools.length instead`);
}
for (const tool of expected.tools) {
  if (copy.includes(tool)) {
    fail(`${PAGE}: contains the typed tool name ${tool} — render MCP_PAGE.tools instead`);
  }
}

// —— a discovery page that is not discoverable is not a discovery page ——————
const sitemap = required("apps/console/src/app/sitemap.xml/route.ts");
if (!sitemap.includes("https://paystage.xyz/mcp")) {
  fail("apps/console/src/app/sitemap.xml/route.ts: does not list https://paystage.xyz/mcp");
}

for (const problem of problems) console.error(`  FAIL ${problem}`);
if (problems.length === 0) {
  for (const line of ok) console.log(`  ok ${line}`);
  console.log(`  ok ${PAGE} renders the artefact's count and every name`);
  console.log(`check-mcp-page: page matches packages/mcp/package.json and all ${tools.length} registered tools`);
  process.exit(0);
}
console.error(`check-mcp-page: ${problems.length} problem(s)`);
process.exit(1);

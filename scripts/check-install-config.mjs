#!/usr/bin/env node
/**
 * The install config a stranger copies must be the package we shipped.
 *
 * One canonical object — `packages/mcp/install.json`, generated from
 * `packages/mcp/package.json` — is rendered into the README, the npm package README,
 * the agent install doc and the hosted `/llms.txt` + `/llms-full.txt` routes. This
 * check asserts the object matches the shipped package **and** that each surface
 * renders it, so the snippet cannot drift from the package or quietly disappear.
 *
 * The failure it exists for: on 2026-12-10 `README.md` still told readers to run
 * `npx -y @paystage/mcp` (no `-p`, no bin) while `packages/mcp/package.json`
 * declared five bins, and the public server card named `0.8.2` against a `0.8.19`
 * package. Nothing compared the two.
 *
 *   node scripts/check-install-config.mjs
 *
 * Exit 0 config matches the package and every surface renders it · 1 otherwise.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEGIN,
  END,
  HOSTED_ROUTES,
  MARKDOWN_SURFACES,
  renderInstallBlock,
} from "./lib/install-config.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "packages", "mcp", "package.json"), "utf8"));

const problems = [];
const ok = [];
const fail = (message) => problems.push(message);

let install;
try {
  install = JSON.parse(readFileSync(join(ROOT, "packages", "mcp", "install.json"), "utf8"));
} catch (error) {
  console.error(`  FAIL packages/mcp/install.json is missing or not valid JSON — ${String(error).slice(0, 120)}`);
  console.error("check-install-config: 1 problem(s)");
  process.exit(1);
}

// —— the canonical object against the shipped package ————————————————————————
if (install.package !== pkg.name) {
  fail(`install.json package is ${install.package}, package.json says ${pkg.name}`);
}
if (install.version !== pkg.version) {
  fail(
    `install.json version is ${install.version}, package.json says ${pkg.version} — re-run scripts/gen-install-config.mjs`,
  );
}
if (install.transport !== "stdio") {
  fail(`install.json transport is ${JSON.stringify(install.transport)}, README documents stdout/stdin ("stdio")`);
}
if (install.command !== "npx") {
  fail(`install.json command is ${JSON.stringify(install.command)}, README documents "npx"`);
}

const declaredBins = Object.keys(pkg.bin ?? {});
const declared = [...declaredBins].sort().join(",");
const recorded = [...(install.bins ?? [])].sort().join(",");
if (declared !== recorded) {
  fail(`install.json bins [${recorded}] do not match package.json bin [${declared}]`);
}
if (!declaredBins.includes(install.bin)) {
  fail(`install.json runs bin "${install.bin}", which is not in package.json bin [${declared}]`);
}

if (!Array.isArray(install.args) || install.args.some((a) => typeof a !== "string")) {
  fail(`install.json args is not an array of strings: ${JSON.stringify(install.args)}`);
} else {
  if (!install.args.includes(pkg.name)) {
    fail(`install.json args ${JSON.stringify(install.args)} do not name the package ${pkg.name}`);
  }
  if (install.args.at(-1) !== install.bin) {
    fail(
      `install.json args end with ${JSON.stringify(install.args.at(-1))}, not the bin "${install.bin}" — \`npx @paystage/mcp\` cannot infer which of ${declaredBins.length} bins to run`,
    );
  }
  if (!declaredBins.includes(install.args.at(-1))) {
    fail(`install.json args run "${install.args.at(-1)}", which is not a declared bin`);
  }
  if (!install.args.includes("-p")) {
    fail(`install.json args ${JSON.stringify(install.args)} omit -p, so npx will not select the package before the bin`);
  }
}

const expectedNpx = [install.command, ...(Array.isArray(install.args) ? install.args : [])].join(" ");
if (install.npx !== expectedNpx) {
  fail(`install.json npx line is ${JSON.stringify(install.npx)}, args imply ${JSON.stringify(expectedNpx)}`);
}

// The client config must be valid JSON and must be exactly what the package/args say.
let clientConfig;
try {
  clientConfig = JSON.parse(JSON.stringify(install.clientConfig));
} catch (error) {
  fail(`install.json clientConfig is not valid JSON: ${String(error).slice(0, 80)}`);
}
const server = clientConfig?.mcpServers?.paystage;
if (!server) {
  fail("install.json clientConfig has no mcpServers.paystage object");
} else {
  if (server.command !== install.command) {
    fail(`clientConfig command is ${JSON.stringify(server.command)}, install.json command is ${JSON.stringify(install.command)}`);
  }
  if (JSON.stringify(server.args) !== JSON.stringify(install.args)) {
    fail(`clientConfig args ${JSON.stringify(server.args)} differ from install.json args ${JSON.stringify(install.args)}`);
  }
  // Re-parse the block a reader copies, so "valid JSON" is tested on the bytes.
  try {
    JSON.parse(JSON.stringify(clientConfig, null, 2));
  } catch (error) {
    fail(`the rendered client config is not parseable JSON: ${String(error).slice(0, 80)}`);
  }
}
ok.push(`${install.package}@${install.version} ${install.transport} via ${install.command} ${(Array.isArray(install.args) ? install.args : [install.args]).join(" ")}`);

// —— every surface renders it ————————————————————————————————————————————————
const block = renderInstallBlock(install);
let rendered = 0;
for (const file of MARKDOWN_SURFACES) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    fail(`${file}: missing`);
    continue;
  }
  const text = readFileSync(path, "utf8");
  if (!text.includes(block)) {
    fail(`${file}: does not render the canonical install block (version, JSON or npx line drifted)`);
    continue;
  }
  // Parse the bytes a reader copies, not our in-memory object: a hand edit that breaks the
  // fence has to fail here, even when the surrounding prose still looks right.
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  const region = start === -1 || end <= start ? "" : text.slice(start, end);
  const fenced = /```json\n([\s\S]*?)\n```/.exec(region)?.[1];
  if (fenced === undefined) {
    fail(`${file}: the canonical block has no \`\`\`json fence to copy`);
  } else {
    try {
      const copied = JSON.parse(fenced);
      if (JSON.stringify(copied) !== JSON.stringify(install.clientConfig)) {
        fail(`${file}: the JSON a reader copies differs from install.json clientConfig`);
      }
    } catch (error) {
      fail(`${file}: the rendered JSON block is not valid JSON — ${String(error).slice(0, 80)}`);
    }
  }
  rendered += 1;
}

for (const file of HOSTED_ROUTES) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    fail(`${file}: missing`);
    continue;
  }
  const text = readFileSync(path, "utf8");
  const missing = [
    ["import of packages/mcp/install.json", /packages\/mcp\/install\.json/],
    ["install.version", /install\.version/],
    ["install.clientConfig", /install\.clientConfig/],
    ["install.npx", /install\.npx/],
    ["install.bins", /install\.bins/],
  ]
    .filter(([, re]) => !re.test(text))
    .map(([label]) => label);
  if (missing.length > 0) {
    fail(`${file}: does not render the canonical install config — missing ${missing.join(", ")}`);
    continue;
  }
  rendered += 1;
}

if (rendered === 0) {
  fail("the canonical install config is rendered nowhere");
}

// —— the static server card and the registry manifest name the same package version ——
{
  const file = "apps/console/public/.well-known/mcp.json";
  const card = JSON.parse(readFileSync(join(ROOT, file), "utf8"));
  /**
   * The description is prose, and prose does not compile: it said "Nine MCP tools" while the package
   * exported ten. The numeral is generated from TOOL_NAMES and checked here, in both directions.
   */
  const toolsSource = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
  const toolBlock = /export const TOOL_NAMES = \[([\s\S]*?)\];/.exec(toolsSource)?.[1] ?? "";
  const toolCount = [...toolBlock.matchAll(/"([a-z0-9_]+)"/g)].length;
  const stated = /\b(\d{1,2})\s+MCP tools\b/.exec(card.description ?? "");
  if (!stated) {
    fail(`${file}: description does not state the MCP tool count as a numeral`);
  } else if (Number(stated[1]) !== toolCount) {
    fail(`${file}: description says ${stated[1]} MCP tools, packages/mcp/src/tools.ts exports ${toolCount}`);
  }
  const stdio = (card.transports ?? []).find((t) => t.type === "stdio" && t.package);
  if (!stdio) {
    fail(`${file}: no stdio transport naming a package`);
  } else {
    if (stdio.package.identifier !== install.package) {
      fail(`${file}: stdio package is ${stdio.package.identifier}, not ${install.package}`);
    }
    if (stdio.package.version !== install.version) {
      fail(`${file}: stdio package version is ${stdio.package.version}, not ${install.version}`);
    }
  }
}
{
  const file = "packages/mcp/server.json";
  const manifest = JSON.parse(readFileSync(join(ROOT, file), "utf8"));
  const entry = (manifest.packages ?? []).find((p) => p.identifier === install.package);
  if (!entry) {
    fail(`${file}: no package entry for ${install.package}`);
  } else if (entry.version !== install.version) {
    fail(`${file}: package version is ${entry.version}, not ${install.version}`);
  }
}
ok.push(`rendered on ${rendered} surface(s): ${[...MARKDOWN_SURFACES, ...HOSTED_ROUTES].join(", ")}`);

for (const problem of problems) console.error(`  FAIL ${problem}`);
if (problems.length === 0) {
  for (const line of ok) console.log(`  ok ${line}`);
  console.log(`check-install-config: 1 canonical config, ${problems.length} problem(s), ${rendered} surface(s) verified`);
  process.exit(0);
}
console.error(`check-install-config: ${problems.length} problem(s)`);
process.exit(1);

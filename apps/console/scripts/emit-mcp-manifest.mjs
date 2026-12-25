#!/usr/bin/env node
/**
 * Emit the MCP manifest the `/mcp-manifest` page renders, so the page cannot drift from `packages/mcp`.
 *
 * The page imports `src/lib/mcp-manifest.generated.json`; every figure on it (version, tool count,
 * tool names, install command, hosted URL) is read from the package by this script. A release bumps
 * `packages/mcp/package.json`, CI runs this with `--check`, and a commit that forgets to re-emit
 * fails instead of publishing last release's page.
 *
 *   node apps/console/scripts/emit-mcp-manifest.mjs          # write the manifest
 *   node apps/console/scripts/emit-mcp-manifest.mjs --check  # exit 1 when it is missing or stale
 *
 * Exit 0 written / current · 1 stale · 2 cannot derive (source unreadable or shaped wrong).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MANIFEST_PATH, deriveMcpManifest, renderMcpManifest } from "../../../scripts/lib/mcp-manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const OUT = join(HERE, "..", "src", "lib", "mcp-manifest.generated.json");
const CHECK = process.argv.includes("--check");

let manifest;
try {
  manifest = deriveMcpManifest(ROOT);
} catch (error) {
  console.error(`mcp-manifest: cannot derive the manifest from packages/mcp — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const text = renderMcpManifest(manifest);

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error(`mcp-manifest: ${MANIFEST_PATH} is missing — the /mcp-manifest page would not build`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") !== text) {
    console.error(`mcp-manifest: ${MANIFEST_PATH} does not match packages/mcp (${manifest.name}@${manifest.version}, ${manifest.toolCount} tools) — re-run this script`);
    process.exit(1);
  }
  console.log(`mcp-manifest: current — ${manifest.name}@${manifest.version}, ${manifest.toolCount} tools`);
  process.exit(0);
}

writeFileSync(OUT, text);
console.log(`mcp-manifest: wrote ${MANIFEST_PATH} — ${manifest.name}@${manifest.version}, ${manifest.toolCount} tools`);

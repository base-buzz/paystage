#!/usr/bin/env node
/**
 * The page's figures must match the package npm actually publishes.
 *
 * `paystage.xyz/mcp-manifest` renders `apps/console/src/lib/mcp-manifest.generated.json`, generated from
 * `packages/mcp`. That removes a typed number from the page, but it cannot prove the page describes
 * what a stranger installs: the repo can be a release ahead of npm (merged, not published) or behind
 * it (a release cut elsewhere). Both are real, both have happened, and neither is visible in a
 * typecheck.
 *
 * So this check compares three things:
 *
 *   1. the committed page manifest — with the manifest re-derived from `packages/mcp` (stale page);
 *   2. `npm view @paystage/mcp version` — the registry's latest version;
 *   3. the tarball for that version — its `package.json` version and its `dist/tools.js`
 *      `TOOL_NAMES`, so the tool count and names are the published ones, not ours.
 *
 *   node scripts/check-mcp-manifest-parity.mjs
 *
 * Exit 0 the page matches the published package · 1 they disagree, with which side is behind
 * · 2 cannot check (registry unreachable, tarball unreadable, source unreadable) — **never 0**.
 * An offline run is not a match, which is the whole point of the third exit code.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MANIFEST_PATH, deriveMcpManifest, renderMcpManifest } from "./lib/mcp-manifest.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = join(ROOT, MANIFEST_PATH);
const NPM = process.env.PAYSTAGE_NPM_BIN || "npm";
const TIMEOUT_MS = 60_000;

/** Numeric comparison of `x.y.z` (prerelease sorts below the release). Returns -1, 0 or 1. */
export function compareVersions(a, b) {
  const core = (v) => v.split("-")[0].split(".").map((part) => Number.parseInt(part, 10));
  const [aCore, bCore] = [core(a), core(b)];
  for (let i = 0; i < Math.max(aCore.length, bCore.length); i += 1) {
    const left = aCore[i] ?? 0;
    const right = bCore[i] ?? 0;
    if (left !== right) return left > right ? 1 : -1;
  }
  const aPre = a.includes("-");
  const bPre = b.includes("-");
  if (aPre !== bPre) return aPre ? -1 : 1;
  return 0;
}

function lastLine(text) {
  return String(text)
    .trim()
    .split("\n")
    .filter((line) => line.trim() !== "")
    .at(-1);
}

function fail(code, lines) {
  for (const line of lines) console.error(line);
  process.exit(code);
}

function runNpm(args) {
  return execFileSync(NPM, args, {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function npmError(what, error) {
  const stderr = String(error?.stderr ?? "").trim().split("\n")[0];
  return [
    `mcp-parity: cannot check — ${what} failed.`,
    "  The published package is unknown, so this is not a pass (exit 2, not 0).",
    stderr ? `  ${NPM}: ${stderr}` : `  ${error instanceof Error ? error.message : String(error)}`,
  ];
}

/** Parse the published `TOOL_NAMES` out of the tarball's compiled `dist/tools.js`. */
function publishedToolNames(tarball) {
  const source = execFileSync("tar", ["-xOzf", tarball, "package/dist/tools.js"], {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const block = /export const TOOL_NAMES\s*=\s*\[([\s\S]*?)\]/.exec(source)?.[1];
  const names = block ? [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]) : [];
  if (names.length === 0) {
    throw new Error("the published tarball has no readable TOOL_NAMES in package/dist/tools.js");
  }
  return names;
}

function publishedPackageVersion(tarball) {
  const source = execFileSync("tar", ["-xOzf", tarball, "package/package.json"], {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const version = JSON.parse(source)?.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error("the published tarball's package.json has no version");
  }
  return version;
}

// —— 1. the page's manifest, and whether it is current for this repo ————————————
let page;
try {
  page = JSON.parse(readFileSync(MANIFEST, "utf8"));
} catch (error) {
  fail(2, [
    `mcp-parity: cannot check — ${MANIFEST_PATH} is missing or unreadable.`,
    `  ${error instanceof Error ? error.message : String(error)}`,
  ]);
}

let repo;
try {
  repo = deriveMcpManifest(ROOT);
} catch (error) {
  fail(2, [
    "mcp-parity: cannot check — packages/mcp is unreadable or shaped unexpectedly.",
    `  ${error instanceof Error ? error.message : String(error)}`,
  ]);
}
if (renderMcpManifest(page) !== renderMcpManifest(repo)) {
  fail(1, [
    `mcp-parity: MISMATCH — ${MANIFEST_PATH} is stale against packages/mcp.`,
    `  repo package: ${repo.name}@${repo.version}, ${repo.toolCount} tools`,
    `  page manifest: ${page.name}@${page.version ?? "?"}, ${Array.isArray(page.tools) ? page.tools.length : "?"} tools`,
    "  run: node apps/console/scripts/emit-mcp-manifest.mjs",
  ]);
}

// —— 2. the registry's latest version, and 3. the tarball it points at ————————————
let publishedVersion;
try {
  publishedVersion = lastLine(runNpm(["view", "@paystage/mcp", "version"]));
} catch (error) {
  fail(2, npmError("`npm view @paystage/mcp version`", error));
}
if (!/^\d+\.\d+\.\d+/.test(publishedVersion ?? "")) {
  fail(2, [
    `mcp-parity: cannot check — npm returned ${JSON.stringify(publishedVersion)} for @paystage/mcp version.`,
    "  A version that cannot be parsed is not a match.",
  ]);
}

const tmp = mkdtempSync(join(tmpdir(), "paystage-mcp-parity-"));
let tarball;
let publishedTools;
let tarballVersion;
try {
  const packed = lastLine(runNpm(["pack", `@paystage/mcp@${publishedVersion}`, "--pack-destination", tmp, "--silent"]));
  tarball = isAbsolute(packed ?? "") ? packed : join(tmp, packed ?? "");
  tarballVersion = publishedPackageVersion(tarball);
  if (tarballVersion !== publishedVersion) {
    throw new Error(`registry says ${publishedVersion}, the tarball is ${tarballVersion}`);
  }
  publishedTools = publishedToolNames(tarball);
} catch (error) {
  rmSync(tmp, { recursive: true, force: true });
  fail(2, npmError(`downloading or reading @paystage/mcp@${publishedVersion}`, error));
}
rmSync(tmp, { recursive: true, force: true });

// —— compare, and say which side is behind ——————————————————————————————————————
const problems = [];
const relation = compareVersions(page.version, tarballVersion);
if (relation > 0) {
  problems.push(`repo ${page.version} ahead of npm ${tarballVersion} — the page describes a build that is not published yet`);
} else if (relation < 0) {
  problems.push(`npm ${tarballVersion} ahead of repo ${page.version} — the page is behind the published package`);
}

const pageTools = new Set(page.tools);
const npmTools = new Set(publishedTools);
const publishedButNotOnPage = publishedTools.filter((name) => !pageTools.has(name));
const onPageButNotPublished = page.tools.filter((name) => !npmTools.has(name));
if (publishedButNotOnPage.length > 0) {
  problems.push(`page behind: npm publishes ${publishedButNotOnPage.length} tool(s) the page does not name — ${publishedButNotOnPage.join(", ")}`);
}
if (onPageButNotPublished.length > 0) {
  problems.push(`page ahead: the page names ${onPageButNotPublished.length} tool(s) npm does not publish — ${onPageButNotPublished.join(", ")}`);
}
if (relation === 0 && problems.length > 0) {
  problems.push(`both sides say ${tarballVersion} but their tool lists differ — the tarball published for this version is not this commit`);
}

console.log(
  `mcp-parity: page ${page.version} / ${page.tools.length} tool(s) · npm ${tarballVersion} / ${publishedTools.length} tool(s)`,
);
if (problems.length > 0) {
  fail(1, ["mcp-parity: MISMATCH between the /mcp-manifest page and the published package:", ...problems.map((problem) => `  ${problem}`)]);
}
console.log(`mcp-parity: match — the page and npm @paystage/mcp@${tarballVersion} agree on version and all ${publishedTools.length} tool names`);
process.exit(0);

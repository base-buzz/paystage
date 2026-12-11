import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The parity check must fail loudly in every direction, and must never call "cannot check" a pass.
 *
 * The registry is faked rather than reached: each case supplies the version `npm view` returns and a
 * tarball containing a chosen `TOOL_NAMES`, so a mismatch is produced deterministically. The offline
 * case is a fake npm that exits non-zero, which is what an unreachable registry does.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/check-mcp-manifest-parity.mjs");

const pkg = JSON.parse(readFileSync(join(ROOT, "packages/mcp/package.json"), "utf8"));
const toolsSource = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
const block = /export const TOOL_NAMES = \[([\s\S]*?)\]/.exec(toolsSource)?.[1] ?? "";
const REPO_TOOLS = [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
assert.ok(REPO_TOOLS.length > 0, "could not read TOOL_NAMES to build the fixture");

/** One patch below the repo version — enough to make the repo ahead of npm. */
function versionBelow(version) {
  const [major, minor, patch] = version.split(".").map(Number);
  return patch > 0 ? `${major}.${minor}.${patch - 1}` : minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
}

function versionAbove(version) {
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Build a tarball shaped like npm's: `package/package.json` plus the compiled `package/dist/tools.js`
 * the check reads. `tar` is already a hard dependency of the check itself.
 */
function makeTarball(work, version, tools) {
  const dir = join(work, "fixture");
  mkdirSync(join(dir, "package", "dist"), { recursive: true });
  writeFileSync(join(dir, "package", "package.json"), JSON.stringify({ name: "@paystage/mcp", version }));
  writeFileSync(
    join(dir, "package", "dist", "tools.js"),
    `export const TOOL_NAMES = [\n${tools.map((name) => `    "${name}",`).join("\n")}\n];\n`,
  );
  const tarball = join(work, "paystage-mcp-fake.tgz");
  const tar = spawnSync("tar", ["-czf", tarball, "-C", dir, "package"], { encoding: "utf8" });
  assert.equal(tar.status, 0, `tar failed: ${tar.stderr}`);
  return tarball;
}

function fakeNpm(work) {
  const path = join(work, "npm");
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (process.env.FAKE_NPM_MODE === "offline") {
  console.error("npm ERR! code ENOTFOUND");
  process.exit(1);
}
if (args[0] === "view" && args.at(-1) === "version") {
  console.log(process.env.FAKE_NPM_VERSION);
  process.exit(0);
}
if (args[0] === "pack") {
  const index = args.indexOf("--pack-destination");
  const destination = args[index + 1];
  const name = "paystage-mcp-fake.tgz";
  fs.copyFileSync(process.env.FAKE_TARBALL, path.join(destination, name));
  console.log(name);
  process.exit(0);
}
console.error("fake npm: unexpected arguments: " + args.join(" "));
process.exit(1);
`,
  );
  chmodSync(path, 0o755);
  return path;
}

function run(work, { version = pkg.version, tools = REPO_TOOLS, mode = "ok", npm } = {}) {
  const tarball = makeTarball(work, version, tools);
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: {
      ...process.env,
      PAYSTAGE_NPM_BIN: npm ?? fakeNpm(work),
      FAKE_NPM_MODE: mode,
      FAKE_NPM_VERSION: version,
      FAKE_TARBALL: tarball,
    },
  });
}

test("exit 0 and says match when page and published package agree", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  try {
    const result = run(work);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /match/);
    assert.match(result.stdout, new RegExp(`npm ${pkg.version} / ${REPO_TOOLS.length} tool`));
    assert.match(result.stdout, new RegExp(`all ${REPO_TOOLS.length} tool names`));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 1 and names the repo as ahead when npm is older", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  const older = versionBelow(pkg.version);
  try {
    const result = run(work, { version: older });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, new RegExp(`repo ${pkg.version} ahead of npm ${older}`));
    assert.doesNotMatch(result.stderr, /cannot check/i);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 1 and names npm as ahead when the page is behind", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  const newer = versionAbove(pkg.version);
  try {
    const result = run(work, { version: newer });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, new RegExp(`npm ${newer} ahead of repo ${pkg.version}`));
    assert.doesNotMatch(result.stderr, /cannot check/i);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 1 when the published tarball has fewer tools than the page", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  try {
    const removed = REPO_TOOLS.at(-1);
    const result = run(work, { tools: REPO_TOOLS.slice(0, -1) });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /page ahead/);
    assert.match(result.stderr, new RegExp(removed));
    assert.match(result.stderr, /same version|not this commit/i);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 1 when the published tarball has a tool the page does not name", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  try {
    const result = run(work, { tools: [...REPO_TOOLS, "a_tool_from_the_future"] });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /page behind/);
    assert.match(result.stderr, /a_tool_from_the_future/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 2, never 0, when the registry cannot be reached", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  try {
    const result = run(work, { mode: "offline" });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /cannot check/);
    assert.match(result.stderr, /not a pass/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("exit 2 when npm itself is missing", () => {
  const work = mkdtempSync(join(tmpdir(), "mcp-parity-test-"));
  try {
    const result = run(work, { npm: join(work, "no-such-npm") });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /cannot check/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

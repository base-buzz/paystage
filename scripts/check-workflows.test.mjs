#!/usr/bin/env node
/**
 * LOW-5 fixtures: a release download in a workflow must come from a pinned tag, be saved to a file and be
 * verified against a SHA-256 before it is extracted — and the committed workflows must pass.
 *
 * The 2026-12-29 audit found `registry-xyz.yml` and `release.yml` fetching `mcp-publisher` from
 * `releases/latest/download/...` and piping it into `tar`. `latest` moves with every upstream release, and a
 * pipe never checks the bytes, so an unreviewed build would run in a job holding `MCP_REGISTRY_KEY` or
 * `id-token: write`. These fixtures pin each way back in.
 *
 * Runs the executable, not a copy of its logic — the exit code is the contract.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-workflows.mjs");

const scratch = mkdtempSync(join(tmpdir(), "check-workflows-"));

after(() => rmSync(scratch, { recursive: true, force: true }));

function run(workflowsDir) {
  try {
    const out = execFileSync(process.execPath, [CHECK, ...(workflowsDir ? ["--workflows-dir", workflowsDir] : [])], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

/** A one-job workflow with the given install step body. */
function fixture(name, stepBody) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "pinned.yml"),
    `name: pinned
on: workflow_dispatch
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - name: Install the publisher
        run: |
${stepBody}
`,
  );
  return dir;
}

const PINNED = `          set -euo pipefail
          VERSION=v1.8.48
          asset=mcp-publisher_linux_amd64.tar.gz
          sha256=480095a6fff36b0e55ab1298098d998460af706dc290d35be22629b81abb0f7d
          curl -fsSL "https://github.com/modelcontextprotocol/registry/releases/download/\${VERSION}/\${asset}" -o "\${RUNNER_TEMP}/\${asset}"
          printf '%s  %s\\n' "$sha256" "\${RUNNER_TEMP}/\${asset}" | sha256sum -c -
          tar xzf "\${RUNNER_TEMP}/\${asset}" -C . mcp-publisher`;

test("the committed workflows pass — both mcp-publisher downloads are pinned and checksummed", () => {
  const result = run();
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /2 pinned release download\(s\)/);
});

test("a pinned tag, saved to a file and sha256sum -c checked passes", () => {
  const result = run(fixture("pinned", PINNED));
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /1 pinned release download/);
});

test("both workflows pin the same mcp-publisher version and the same per-architecture checksums", () => {
  const pins = ["registry-xyz.yml", "release.yml"].map((file) => {
    const text = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    return {
      version: /MCP_PUBLISHER_VERSION=(\S+)/.exec(text)?.[1],
      checksums: [...text.matchAll(/sha256=([a-f0-9]{64})/g)].map((m) => m[1]),
    };
  });
  assert.match(pins[0].version ?? "", /^v\d+\.\d+\.\d+$/, "no semver tag pin");
  assert.equal(pins[0].checksums.length, 2, "expected a checksum for each Linux architecture");
  assert.deepEqual(pins[0], pins[1], "the two workflows have drifted apart");
});

test("the 2026-12-29 shape — releases/latest piped into tar — fails", () => {
  const latest = `          curl -sSL "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_linux_amd64.tar.gz" | tar xz mcp-publisher`;
  const result = run(fixture("latest", latest));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /releases\/latest\/download/);
  assert.match(result.out, /pipes a download straight into an extractor/);
});

test("a pinned tag still piped into tar fails, because the bytes are never checked", () => {
  const piped = `          curl -sSL "https://github.com/modelcontextprotocol/registry/releases/download/v1.8.48/mcp-publisher_linux_amd64.tar.gz" | tar xz mcp-publisher`;
  const result = run(fixture("pinned-piped", piped));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /pipes a download straight into an extractor/);
});

test("a pinned download extracted without sha256sum -c fails", () => {
  const unchecked = PINNED.replace("          printf '%s  %s\\n' \"$sha256\" \"${RUNNER_TEMP}/${asset}\" | sha256sum -c -\n", "");
  assert.notEqual(unchecked, PINNED, "fixture rewrite did not apply");
  const result = run(fixture("no-checksum", unchecked));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /without a sha256sum -c check/);
});

test("a comment quoting the old command is not a step", () => {
  const commented = `          # curl -sSL "https://github.com/modelcontextprotocol/registry/releases/latest/download/x.tar.gz" | tar xz
          echo ok`;
  const result = run(fixture("comment", commented));
  assert.equal(result.code, 0, result.out);
});

test("an unreadable workflows directory exits 2, not 0", () => {
  const result = run(join(scratch, "does-not-exist"));
  assert.equal(result.code, 2, result.out);
  assert.match(result.out, /cannot read/);
});

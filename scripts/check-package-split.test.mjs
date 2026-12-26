#!/usr/bin/env node
/**
 * #2078's proof: the package-split guard fails when packages/* differs from README's published
 * list plus the named private set, passes when both sides agree, and never treats unreadable
 * input as a pass.
 *
 *   node --test scripts/check-package-split.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL("./check-package-split.mjs", import.meta.url));

function makeTempRoot() {
  // TMPDIR can be read-only inside a sandboxed worktree; /tmp is the fallback (and the normal case in CI).
  for (const base of [tmpdir(), "/tmp"]) {
    try {
      return mkdtempSync(join(base, "package-split-"));
    } catch {
      // try the next writable temporary directory
    }
  }
  throw new Error("no writable temporary directory for the package-split fixture");
}

function fixture({ manifests, readme }) {
  const root = makeTempRoot();
  mkdirSync(join(root, "packages"), { recursive: true });
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, "packages", dir), { recursive: true });
    writeFileSync(join(root, "packages", dir, "package.json"), JSON.stringify(manifest));
  }
  writeFileSync(join(root, "README.md"), readme);
  return root;
}

function readmeFor({ published = ["@paystage/pub-a", "@paystage/pub-b"], privateEntries = [["@paystage/priv-c", "internal Worker"]], statedPublished = 2, statedTotal = 3 } = {}) {
  const publishedRows = published.map((name) => `| \`${name}\` | role | npm |`).join("\n");
  const privateRows = privateEntries.map(([name, reason]) => `| \`${name}\` | ${reason} |`).join("\n");
  return `# Fixture

## Packages

**${statedPublished} of the ${statedTotal} workspace packages are published to npm; the other ones are private:**

<!-- packages:private:start -->
| Private package | Why it is not published to npm |
| --- | --- |
${privateRows}
<!-- packages:private:end -->

<!-- packages:table:start -->
| Package | Role | Links |
| --- | --- | --- |
${publishedRows}
<!-- packages:table:end -->
`;
}

async function spawnCheck(root) {
  try {
    const { stdout, stderr } = await run(process.execPath, [SCRIPT], {
      env: { ...process.env, PAYSTAGE_ROOT: root },
      encoding: "utf8",
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

const BASE_MANIFESTS = {
  "pub-a": { name: "@paystage/pub-a", version: "1.0.0", private: false },
  "pub-b": { name: "@paystage/pub-b", version: "1.0.0" },
  "priv-c": { name: "@paystage/priv-c", version: "1.0.0", private: true },
};

test("passes when packages/* equals README's published list plus named private set", async () => {
  const root = fixture({
    manifests: BASE_MANIFESTS,
    readme: readmeFor(),
  });
  // A directory with no package.json is not a workspace package.
  mkdirSync(join(root, "packages", "session-key-contract"), { recursive: true });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /3 workspace package\(s\) = 2 published \+ 1 private/);
    assert.match(result.stdout, /ignored non-package dir/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when packages/* has a package neither published nor named private", async () => {
  const root = fixture({
    manifests: {
      ...BASE_MANIFESTS,
      "pub-extra": { name: "@paystage/pub-extra", version: "1.0.0", private: false },
    },
    readme: readmeFor(),
  });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /packages\/\* has 4 workspace package\(s\)/);
    assert.match(result.stderr, /published list \(2\) \+ named private set \(1\) = 3/);
    assert.match(result.stderr, /@paystage\/pub-extra/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a private package is missing from the named private set", async () => {
  const root = fixture({
    manifests: BASE_MANIFESTS,
    readme: readmeFor({ privateEntries: [] }),
  });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /@paystage\/priv-c is private on disk/);
    assert.match(result.stderr, /packages\/\* has 3 workspace package\(s\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a named private package has no stated reason", async () => {
  const root = fixture({
    manifests: BASE_MANIFESTS,
    readme: readmeFor({ privateEntries: [["@paystage/priv-c", ""]] }),
  });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /gives no reason for @paystage\/priv-c/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when the README states the wrong split counts", async () => {
  const root = fixture({
    manifests: BASE_MANIFESTS,
    readme: readmeFor({ statedPublished: 2, statedTotal: 4 }),
  });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /states 2 of 4 workspace packages/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("exits 2 when the README has no Packages markers — unreadable is not a pass", async () => {
  const root = fixture({
    manifests: BASE_MANIFESTS,
    readme: "# Fixture\n\nNo package section here.\n",
  });
  try {
    const result = await spawnCheck(root);
    assert.equal(result.code, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /UNVERIFIABLE/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

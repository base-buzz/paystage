#!/usr/bin/env node
/**
 * #1183's proof: the private-manifest guard fails when a private name exists on npm, passes when it
 * answers 404, and treats an unreadable registry as unverified rather than a pass.
 *
 *   node --test scripts/check-private-published.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const SCRIPT = fileURLToPath(new URL("./check-private-published.mjs", import.meta.url));

function fixture(manifests) {
  const root = mkdtempSync(join(tmpdir(), "private-published-"));
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, "packages", dir), { recursive: true });
    writeFileSync(join(root, "packages", dir, "package.json"), JSON.stringify(manifest));
  }
  return root;
}

async function withRegistry(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function spawnCheck(root, registry) {
  try {
    const { stdout, stderr } = await run(process.execPath, [SCRIPT], {
      env: { ...process.env, PAYSTAGE_ROOT: root, NPM_REGISTRY: registry },
      encoding: "utf8",
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

test("fails when a private manifest's name is already on npm", async () => {
  const root = fixture({
    "on-npm": { name: "@paystage/on-npm", version: "0.1.0", private: true },
  });
  try {
    await withRegistry(
      (req, res) => {
        const name = decodeURIComponent(req.url.replace(/^\//, ""));
        if (name === "@paystage/on-npm") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        } else {
          res.writeHead(404);
          res.end("{}");
        }
      },
      async (registry) => {
        const result = await spawnCheck(root, registry);
        assert.equal(result.code, 1, result.stdout + result.stderr);
        assert.match(result.stderr, /@paystage\/on-npm/);
        assert.match(result.stderr, /private/);
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("passes when every private manifest answers 404, and ignores non-private manifests on npm", async () => {
  const root = fixture({
    unpublished: { name: "@paystage/unpublished", version: "0.1.0", private: true },
    published: { name: "@paystage/published", version: "0.1.0", private: false },
  });
  try {
    await withRegistry(
      (req, res) => {
        const name = decodeURIComponent(req.url.replace(/^\//, ""));
        if (name === "@paystage/published") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        } else {
          res.writeHead(404);
          res.end("{}");
        }
      },
      async (registry) => {
        const result = await spawnCheck(root, registry);
        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /@paystage\/unpublished/);
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("exits 2 when the registry cannot be read — unverified is not a pass", async () => {
  const root = fixture({
    unpublished: { name: "@paystage/unpublished", version: "0.1.0", private: true },
  });
  try {
    await withRegistry(
      (_req, res) => {
        res.writeHead(500);
        res.end("error");
      },
      async (registry) => {
        const result = await spawnCheck(root, registry);
        assert.equal(result.code, 2, result.stdout + result.stderr);
        assert.match(result.stderr, /UNVERIFIED/);
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

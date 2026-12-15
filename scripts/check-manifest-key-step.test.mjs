#!/usr/bin/env node
/**
 * #1339 fixtures: the deploy-console MANIFEST_KEY guard must go red when the secret step is set
 * before the Worker deploy, and green on the committed workflow and on both documented fixes.
 *
 * Runs the executable, not a copy of its logic — the exit code is the contract.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-manifest-key-step.mjs");
const WRANGLER_ERROR =
  "Secret edit failed. You attempted to modify a secret, but the latest version of your Worker isn't currently deployed";
const scratch = mkdtempSync(join(tmpdir(), "manifest-key-step-"));

after(() => rmSync(scratch, { recursive: true, force: true }));

function run(workflowPath) {
  try {
    const out = execFileSync(process.execPath, [CHECK, ...(workflowPath ? ["--workflow", workflowPath] : [])], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

function fixture(name, steps) {
  const path = join(scratch, `${name}.yml`);
  writeFileSync(
    path,
    `name: deploy-console
on: push
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
${steps}
`,
  );
  return path;
}

const DEPLOY_STEP = `      - name: Deploy Worker
        uses: cloudflare/wrangler-action@v3
        with:
          command: deploy
          wranglerVersion: "4"`;
const SECRET_STEP = `      - name: Set manifest key (seeds API)
        run: printf '%s' "$KEY" | npx wrangler secret put MANIFEST_KEY`;
const VERSIONS_SECRET_STEP = `      - name: Set manifest key (seeds API)
        run: printf '%s' "$KEY" | npx wrangler versions secret put MANIFEST_KEY`;

test("the committed deploy-console workflow passes", () => {
  const result = run();
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /deploy-safe/);
});

test("a secret set after Deploy Worker passes", () => {
  const result = run(fixture("after", `${DEPLOY_STEP}\n${SECRET_STEP}`));
  assert.equal(result.code, 0, result.out);
});

test("the #1339 regression — secret before Deploy Worker — fails", () => {
  const result = run(fixture("before", `${SECRET_STEP}\n${DEPLOY_STEP}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /wrangler secret put MANIFEST_KEY/);
  assert.ok(result.out.includes(WRANGLER_ERROR), result.out);
});

test("a workflow with no MANIFEST_KEY secret step fails", () => {
  const result = run(fixture("missing", DEPLOY_STEP));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no MANIFEST_KEY secret step/);
});

test("wrangler versions secret put passes only when a deploy follows it", () => {
  const withDeploy = run(fixture("versions-deploy", `${VERSIONS_SECRET_STEP}\n${DEPLOY_STEP}`));
  assert.equal(withDeploy.code, 0, withDeploy.out);

  const withVersionsDeploy = run(
    fixture(
      "versions-versions-deploy",
      `${VERSIONS_SECRET_STEP}\n      - name: Deploy Worker\n        run: npx wrangler versions deploy`,
    ),
  );
  assert.equal(withVersionsDeploy.code, 0, withVersionsDeploy.out);

  const withoutDeploy = run(fixture("versions-only", VERSIONS_SECRET_STEP));
  assert.equal(withoutDeploy.code, 1, withoutDeploy.out);
  assert.match(withoutDeploy.out, /no later deploy/);
});

test("an unreadable workflow exits 2, not 0", () => {
  const result = run(join(scratch, "does-not-exist.yml"));
  assert.equal(result.code, 2, result.out);
});

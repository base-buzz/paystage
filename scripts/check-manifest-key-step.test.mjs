#!/usr/bin/env node
/**
 * #1339 fixtures: the deploy-console MANIFEST_KEY guard goes red on the 2026-12-15 shape and on each
 * way a "fix" can look right while leaving the key off the live Worker, and green on the committed
 * workflow and on wrangler's own documented fixes.
 *
 * Runs the executable, not a copy of its logic — the exit code is the contract.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-manifest-key-step.mjs");
/** wrangler 4.156.0, `throwIfLatestVersionNotDeployed`. */
const WRANGLER_ERROR =
  "Secret edit failed. You attempted to modify a secret, but the latest version of your Worker isn't currently deployed";

const scratch = (() => {
  mkdirSync(join(ROOT, "tmp"), { recursive: true });
  return mkdtempSync(join(ROOT, "tmp", "manifest-key-step-"));
})();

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

/** The shape that failed on 2026-12-15: versions secret put, full uuid, no-versions text, but no deploy after it. */
const VERSIONS_STEP = `      - name: Set manifest key (seeds API)
        run: |
          VERSION_OUTPUT=$(printf '%s' "$KEY" | npx wrangler versions secret put MANIFEST_KEY 2>&1)
          VERSION_ID=$(echo "$VERSION_OUTPUT" | grep -oE 'Created version [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
          if echo "$VERSION_OUTPUT" | grep -qF "There are currently no uploaded versions of this Worker"; then exit 1; fi
          npx wrangler versions deploy "$VERSION_ID@100%" --yes`;

test("the committed deploy-console workflow passes", () => {
  const result = run();
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /deploy-safe/);
});

test("wrangler's fix 2 — secret set after Deploy Worker — passes", () => {
  const result = run(fixture("after", `${DEPLOY_STEP}\n${SECRET_STEP}`));
  assert.equal(result.code, 0, result.out);
});

test("wrangler's fix 1 — versions secret put, then deploy that version — passes", () => {
  const result = run(fixture("versions-then-deploy", `${DEPLOY_STEP}\n${VERSIONS_STEP}`));
  assert.equal(result.code, 0, result.out);
});

test("the #1339 regression — secret put before Deploy Worker — fails, naming wrangler's error", () => {
  const result = run(fixture("before", `${SECRET_STEP}\n${DEPLOY_STEP}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /wrangler secret put MANIFEST_KEY/);
  assert.ok(result.out.includes(WRANGLER_ERROR), result.out);
});

test("a versions secret put with no deploy after it fails", () => {
  const steps = VERSIONS_STEP.replace(/\n          npx wrangler versions deploy.*$/m, "");
  const result = run(fixture("versions-only", `${DEPLOY_STEP}\n${steps}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no later deploy/);
});

test("a hex version-id parse fails, because it truncates the UUID", () => {
  const uuidGrep = "grep -oE 'Created version [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'";
  const steps = VERSIONS_STEP.replace(uuidGrep, "grep -oP 'Created version \\\\K[a-f0-9]+'");
  assert.notEqual(steps, VERSIONS_STEP, "fixture rewrite did not apply");
  const result = run(fixture("hex-parse", `${DEPLOY_STEP}\n${steps}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /hex/);
});

test("a versions secret put that does not match the no-versions error fails", () => {
  const steps = VERSIONS_STEP.replace(
    /if echo "\$VERSION_OUTPUT" \| grep -qF "There are currently no uploaded versions of this Worker"; then exit 1; fi/,
    "",
  );
  assert.notEqual(steps, VERSIONS_STEP, "fixture rewrite did not apply");
  const result = run(fixture("no-versions-unmatched", `${DEPLOY_STEP}\n${steps}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no-versions error/);
});

test("a workflow with no MANIFEST_KEY secret step fails", () => {
  const result = run(fixture("missing", DEPLOY_STEP));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no MANIFEST_KEY secret step/);
});

test("an echoed mention of the command is not a step", () => {
  const mention = `      - name: Set manifest key (seeds API)
        run: echo "ERROR: wrangler secret put MANIFEST_KEY failed"`;
  const result = run(fixture("mention", `${DEPLOY_STEP}\n${mention}`));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no MANIFEST_KEY secret step/);
});

test("an unreadable workflow exits 2, not 0", () => {
  const result = run(join(scratch, "does-not-exist.yml"));
  assert.equal(result.code, 2, result.out);
});

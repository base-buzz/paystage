import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** A writable scratch directory: the OS temp dir first, then the repo's own tmp/. */
function scratchDir(prefix) {
  for (const base of [tmpdir(), join(ROOT, "tmp")]) {
    try {
      mkdirSync(base, { recursive: true });
      return mkdtempSync(join(base, prefix));
    } catch {
      // /work/tmp is not writable from every sandbox
    }
  }
  throw new Error("no writable temp directory");
}

/**
 * #1991 — the console sourcemap budget check, against a fake app whose `wrangler` writes maps of a
 * known size. No Cloudflare, no network, no real build.
 */
const ROOT = resolve(import.meta.dirname, "..");
const CHECK = join(ROOT, "scripts/check-console-sourcemap-budget.mjs");

/** A throwaway app with a stub `node_modules/.bin/wrangler` that writes `mapBytes` into --outdir (`null` = no map). */
function fakeApp(mapBytes) {
  const dir = scratchDir("console-sourcemap-budget-test-");
  const binDir = join(dir, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  // The input the check measures: wrangler.toml's `main`, written by the OpenNext build.
  mkdirSync(join(dir, ".open-next"), { recursive: true });
  writeFileSync(join(dir, ".open-next", "worker.js"), "export default {};\n");
  const stub = join(binDir, "wrangler");
  writeFileSync(
    stub,
    `#!/usr/bin/env node
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const out = process.argv[process.argv.indexOf("--outdir") + 1];
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "worker.js"), "export default {};\\n");
if (${mapBytes} !== null) writeFileSync(join(out, "worker.js.map"), "x".repeat(${mapBytes}));
`,
    { mode: 0o755 },
  );
  return dir;
}

function runCheck(appDir, extra = []) {
  try {
    return {
      status: 0,
      out: execFileSync(process.execPath, [CHECK, "--dir", appDir, ...extra], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
    };
  } catch (error) {
    return { status: error.status, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

test("a map under the limit passes and the total is reported", () => {
  const app = fakeApp(1000);
  try {
    const result = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /1000 bytes/);
    assert.match(result.out, /within the 2000 byte budget/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("a map over the limit fails with the size and the 10021 consequence", () => {
  const app = fakeApp(3000);
  try {
    const result = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /3000 bytes/);
    assert.match(result.out, /10021/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("a map exactly at the limit passes (the limit is inclusive)", () => {
  const app = fakeApp(2000);
  try {
    const result = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(result.status, 0, result.out);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

/**
 * #1995: the console had `upload_source_maps = false` while its dry-run maps were 67,304 KiB, and the first version of
 * this check still failed on the budget and blocked the deploy. Over budget with maps off is a warning, not a failure;
 * the same app with maps on must still fail. Without this fixture the fix had no test, so it could come back silently.
 */
test("over the limit with upload_source_maps = false warns and passes, and the same app with maps on fails", () => {
  const app = fakeApp(3000);
  try {
    writeFileSync(join(app, "wrangler.toml"), 'name = "maps-off"\nupload_source_maps = false\n');
    const off = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(off.status, 0, off.out);
    assert.match(off.out, /3000 bytes/);
    assert.match(off.out, /upload_source_maps = false, so they are not uploaded and the deploy is not blocked/);

    writeFileSync(join(app, "wrangler.toml"), 'name = "maps-on"\nupload_source_maps = true\n');
    const on = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(on.status, 1, on.out);
    assert.match(on.out, /10021/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("no sourcemap produced is a failure, not a pass", () => {
  const app = fakeApp(null);
  try {
    const result = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /no sourcemap/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("a wrangler that fails exits 2, which is not a pass", () => {
  const app = scratchDir("console-sourcemap-budget-test-");
  try {
    const binDir = join(app, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(app, ".open-next"), { recursive: true });
    writeFileSync(join(app, ".open-next", "worker.js"), "export default {};\n");
    writeFileSync(join(binDir, "wrangler"), "#!/usr/bin/env node\nconsole.error('boom'); process.exit(3);\n", { mode: 0o755 });
    const result = runCheck(app);
    assert.equal(result.status, 2, result.out);
    assert.match(result.out, /cannot measure/);
    assert.match(result.out, /wrangler dry-run failed/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

/**
 * 2027-01-01: in the gate's merged-result worktree there is no OpenNext build (the fixes commit changes
 * test files), so the dry-run failed on the missing bundle and the check could not pass whatever the
 * change was. An absent input is exit 2 with the reason, not a wrangler error, and the manifest marks
 * this check allowExit2. deploy-console.yml runs it after console-opennext, where the budget still fails.
 */
test("an absent OpenNext build exits 2 with the reason instead of a wrangler failure", () => {
  const app = scratchDir("console-sourcemap-budget-test-");
  try {
    const binDir = join(app, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    // A wrangler that would fail loudly if it were reached: absence must be decided before it runs.
    writeFileSync(join(binDir, "wrangler"), "#!/usr/bin/env node\nconsole.error('WRANGLER SHOULD NOT RUN'); process.exit(9);\n", { mode: 0o755 });
    const result = runCheck(app);
    assert.equal(result.status, 2, result.out);
    assert.match(
      result.out,
      /cannot measure — no opennext build in this tree; the deploy-console workflow runs this check after console-opennext/,
    );
    assert.doesNotMatch(result.out, /WRANGLER SHOULD NOT RUN/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("the bundle path comes from wrangler.toml's main, so a moved output is measured", () => {
  const app = fakeApp(1000);
  try {
    writeFileSync(join(app, "wrangler.toml"), 'name = "moved"\nmain = "dist/worker.js"\n');
    // The default location is absent; only the configured main exists.
    rmSync(join(app, ".open-next"), { recursive: true, force: true });
    mkdirSync(join(app, "dist"), { recursive: true });
    writeFileSync(join(app, "dist", "worker.js"), "export default {};\n");
    const result = runCheck(app, ["--limit-bytes", "2000"]);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /1000 bytes/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

const WIRING = [
  "name: deploy-console",
  "jobs:",
  "  deploy:",
  "    steps:",
  "      - name: Build Worker bundle (OpenNext)",
  "        run: npx opennextjs-cloudflare build",
  "      - name: Check the encoded sourcemap budget",
  "        run: node scripts/check-console-sourcemap-budget.mjs",
  "      - name: Deploy Worker",
  "        uses: cloudflare/wrangler-action@v3",
  "        with:",
  "          command: deploy",
  "",
].join("\n");

/** Runs the static wiring mode against a workflow fixture (never the dry-run). */
function runWiring(workflowText) {
  const dir = scratchDir("console-sourcemap-wiring-test-");
  try {
    const file = join(dir, "workflow.yml");
    writeFileSync(file, workflowText);
    try {
      return {
        status: 0,
        out: execFileSync(process.execPath, [CHECK, "--wiring", "--workflow", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
      };
    } catch (error) {
      return { status: error.status, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the wiring check passes when the budget runs after the build and before the deploy", () => {
  const result = runWiring(WIRING);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /after the build and before the deploy/);
});

test("the wiring check fails when the budget step moves after the deploy", () => {
  const check = "      - name: Check the encoded sourcemap budget\n        run: node scripts/check-console-sourcemap-budget.mjs\n";
  const deploy = "      - name: Deploy Worker\n        uses: cloudflare/wrangler-action@v3\n        with:\n          command: deploy\n";
  const result = runWiring(WIRING.replace(check, "").replace(deploy, `${deploy}${check}`));
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /after Deploy Worker/);
});

test("the wiring check fails when the budget step moves before the build", () => {
  const build = "      - name: Build Worker bundle (OpenNext)\n        run: npx opennextjs-cloudflare build\n";
  const check = "      - name: Check the encoded sourcemap budget\n        run: node scripts/check-console-sourcemap-budget.mjs\n";
  const result = runWiring(WIRING.replace(build, "").replace(check, `${check}${build}`));
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /before the OpenNext build/);
});

test("the wiring check fails when the workflow does not run the budget at all", () => {
  const result = runWiring("name: deploy-console\njobs:\n  deploy:\n    steps:\n      - name: Deploy Worker\n        with:\n          command: deploy\n");
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /does not run/);
});

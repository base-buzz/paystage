#!/usr/bin/env node
/**
 * Verify the #2366 ops patch without touching the shared ops checkout: clone the local ops repo,
 * check out its origin/main base, apply the patch, and run the gate/ledger tests + guards.
 *
 *   node patches/2366-gate-main-comparison/verify.mjs
 *
 * OPS_REPO overrides the source checkout (default: /work/.wt/ops-run, then /work/paystage-ops).
 * Exit 0 all checks/tests pass · 1 a check failed · 2 input unavailable.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FREE_ROOT = resolve(HERE, "..", "..");
const opsRepo = [process.env.OPS_REPO, "/work/.wt/ops-run", "/work/paystage-ops"]
  .find((p) => p && existsSync(join(p, ".git")));
if (!opsRepo) { console.error("verify-2366: ops repo not found (set OPS_REPO)"); process.exit(2); }
const patch = join(HERE, "gate-main-comparison.patch");
if (!existsSync(patch)) { console.error(`verify-2366: missing ${patch}`); process.exit(2); }

const gitOut = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let base;
try {
  base = gitOut(opsRepo, ["rev-parse", "--verify", "origin/main^{commit}"]);
} catch {
  try { base = gitOut(opsRepo, ["rev-parse", "--verify", "main^{commit}"]); }
  catch { console.error("verify-2366: cannot resolve ops origin/main or main"); process.exit(2); }
}

const tmpRoot = join(FREE_ROOT, "artefacts", "tmp");
mkdirSync(tmpRoot, { recursive: true });
const dir = mkdtempSync(join(tmpRoot, "verify-2366-"));
const run = (cmd, args, env = {}) => {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.status !== 0) {
    console.error(`verify-2366: FAILED ${cmd} ${args.join(" ")}`);
    console.error(`${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n"));
    process.exit(1);
  }
  return String(result.stdout ?? "");
};
try {
  execFileSync("git", ["clone", "--shared", "--no-checkout", opsRepo, dir], { stdio: "pipe", timeout: 120_000 });
  run("git", ["checkout", "-q", "-B", "verify-2366", base]);
  run("git", ["-c", "user.name=verify", "-c", "user.email=verify@example.invalid", "am", patch]);
  const nodeModules = join(opsRepo, "node_modules");
  if (existsSync(nodeModules)) symlinkSync(nodeModules, join(dir, "node_modules"));
  const gateRoot = join(dir, "gate-root");
  const tmpDir = join(dir, "tmp");
  mkdirSync(gateRoot, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });
  const childEnv = { CI_GATE_ROOT: gateRoot, TMPDIR: tmpDir };

  const tests = [
    "bin/pre-push-ci.test.mjs",
    "bin/check-push-gate-ledger.test.mjs",
    "bin/push-lanes.test.mjs",
    "bin/lib/ci-gate.test.mjs",
    "bin/push-speed.test.mjs",
  ];
  const checks = [
    "bin/check-pre-push-check-set.mjs",
    "bin/check-push-gate-ledger.mjs",
    "bin/check-ci-gate-cap.mjs",
    "bin/check-ci-gate-cache.mjs",
    "bin/check-option1-gate-fix.mjs",
    "bin/check-prepush-pass.mjs",
    "bin/check-push-speed.mjs",
  ];
  for (const check of checks) {
    const out = run("node", [check], childEnv).trim().split("\n").pop();
    console.log(`verify-2366: ${out}`);
  }
  const testOut = run("node", ["--test", ...tests], childEnv);
  const summary = testOut.split("\n").filter((line) => /^ℹ (tests|pass|fail|skipped) /.test(line))
    .map((line) => line.replace(/^ℹ /, "")).join(", ");
  if (!/\bfail 0\b/.test(summary)) { console.error(`verify-2366: tests failed: ${summary}`); process.exit(1); }
  console.log(`verify-2366: patch applies cleanly to ops origin/main ${base.slice(0, 8)}; guards pass; node --test ${summary}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

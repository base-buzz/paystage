#!/usr/bin/env node
/**
 * Verify the #2381 ops patch without touching the shared ops checkout:
 * clone the local ops repo, apply #2381 to origin/main, link node_modules and run the
 * gate-check-set guard plus the lane-propose / lane-brief / lane-collect / lane-spawn tests.
 *
 *   node patches/2381-lane-brief-gate-check-set/verify.mjs
 *
 * OPS_REPO overrides the source checkout (default: /work/.wt/ops-run, then /work/paystage-ops).
 * Exit 0 all checks/tests pass · 1 a check failed · 2 input unavailable.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FREE_ROOT = resolve(HERE, "..", "..");
const opsRepo = [process.env.OPS_REPO, "/work/.wt/ops-run", "/work/paystage-ops"].find((p) => p && existsSync(join(p, ".git")));
if (!opsRepo) { console.error("verify-2381: ops repo not found (set OPS_REPO)"); process.exit(2); }
const patch = join(HERE, "lane-brief-gate-check-set.patch");
if (!existsSync(patch)) { console.error(`verify-2381: missing ${patch}`); process.exit(2); }

const tmpRoot = join(FREE_ROOT, "artefacts", "tmp");
mkdirSync(tmpRoot, { recursive: true });
const dir = join(tmpRoot, `verify-2381-${process.pid}`);
const childEnv = { ...process.env };
delete childEnv.LOOP_DB_URL;
const run = (cmd, args, cwd = dir) => {
  const r = spawnSync(cmd, args, { cwd, env: childEnv, encoding: "utf8", timeout: 180_000 });
  if (r.status !== 0) {
    console.error(`verify-2381: FAILED ${cmd} ${args.join(" ")}`);
    console.error(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n"));
    process.exit(1);
  }
  return String(r.stdout ?? "");
};
try {
  execFileSync("git", ["clone", "--shared", "--no-checkout", opsRepo, dir], { stdio: "pipe", timeout: 120_000 });
  run("git", ["checkout", "-q", "origin/main", "-b", "verify-2381"]);
  run("git", ["-c", "user.name=verify", "-c", "user.email=verify@example.invalid", "am", "-3", patch]);
  const nm = join(opsRepo, "node_modules");
  if (existsSync(nm)) symlinkSync(nm, join(dir, "node_modules"));
  mkdirSync(join(dir, "tmp"), { recursive: true });
  childEnv.TMPDIR = join(dir, "tmp");
  console.log(`verify-2381: ${run("node", ["bin/check-lane-brief-gate-set.mjs"]).trim().split("\n").pop()}`);
  console.log(`verify-2381: ${run("node", ["bin/check-ci-local-parity.mjs"]).trim().split("\n").pop()}`);
  const tests = run("node", [
    "--test",
    "bin/lane-propose.test.mjs",
    "bin/lane-brief-gate-set.test.mjs",
    "bin/lane-collect-final.test.mjs",
    "bin/lane-collect.test.mjs",
    "bin/lane-spawn-declared-files.test.mjs",
    "bin/lane-spawn-deps.test.mjs",
    "bin/lane-spawn-known-failures.test.mjs",
    "bin/lane-spawn-load.test.mjs",
    "bin/lane-spawn-plan.test.mjs",
  ]);
  const summary = tests.split("\n").filter((l) => /^ℹ (tests|pass|fail) /.test(l)).map((l) => l.replace(/^ℹ /, "")).join(", ");
  if (!/fail 0\b/.test(summary)) { console.error(`verify-2381: tests failed: ${summary}`); process.exit(1); }
  console.log(`verify-2381: patch applies cleanly; guard passes; node --test ${summary}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

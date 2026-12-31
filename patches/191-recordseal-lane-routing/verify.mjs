#!/usr/bin/env node
/**
 * Verify the #191 ops patch without touching the shared ops checkout:
 * clone the local ops repo, apply #189 then #191 to origin/main, link node_modules and run
 * the route-decision guards and the router/lane tests.
 *
 *   node patches/191-recordseal-lane-routing/verify.mjs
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
if (!opsRepo) { console.error("verify-191: ops repo not found (set OPS_REPO)"); process.exit(2); }
const patch189 = join(FREE_ROOT, "patches", "189-nvidia-lane-overflow", "nvidia-lane-overflow.patch");
const patch191 = join(HERE, "runcomputer-plan-lane-routing.patch");
for (const p of [patch189, patch191]) if (!existsSync(p)) { console.error(`verify-191: missing ${p}`); process.exit(2); }

const tmpRoot = join(FREE_ROOT, "artefacts", "tmp");
mkdirSync(tmpRoot, { recursive: true });
const dir = join(tmpRoot, `verify-191-${process.pid}`);
const run = (cmd, args, cwd = dir) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 180_000 });
  if (r.status !== 0) {
    console.error(`verify-191: FAILED ${cmd} ${args.join(" ")}`);
    console.error(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-20).join("\n"));
    process.exit(1);
  }
  return String(r.stdout ?? "");
};
try {
  execFileSync("git", ["clone", "--shared", "--no-checkout", opsRepo, dir], { stdio: "pipe", timeout: 120_000 });
  run("git", ["checkout", "-q", "origin/main", "-b", "verify-191"]);
  run("git", ["-c", "user.name=verify", "-c", "user.email=verify@example.invalid", "am", patch189]);
  run("git", ["-c", "user.name=verify", "-c", "user.email=verify@example.invalid", "am", patch191]);
  const nm = join(opsRepo, "node_modules");
  if (existsSync(nm)) symlinkSync(nm, join(dir, "node_modules"));
  for (const check of ["bin/check-runcomputer-plan.mjs", "bin/check-nvidia-overflow.mjs", "bin/check-lane-quota-cooling.mjs"]) {
    console.log(`verify-191: ${run("node", [check]).trim().split("\n").pop()}`);
  }
  const tests = run("node", ["--test",
    "bin/lib/model-router.test.mjs", "bin/model-router-pool.test.mjs", "bin/lane-start.test.mjs",
    "bin/check-runcomputer-free-only.test.mjs", "bin/lib/model-routing-config.test.mjs",
    "bin/lib/lane-quota-cooling.test.mjs", "bin/lib/model-pool.test.mjs"]);
  const summary = tests.split("\n").filter((l) => /^ℹ (tests|pass|fail) /.test(l)).map((l) => l.replace(/^ℹ /, "")).join(", ");
  console.log(`verify-191: 189+191 apply cleanly; route guards pass; node --test ${summary}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

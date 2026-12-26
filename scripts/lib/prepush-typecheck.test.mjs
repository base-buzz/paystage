/**
 * The rules behind the pre-push typecheck (#1994), on fixture trees.
 *
 * Each case is one shape of the defect the hook used to miss:
 *   - a shared `node_modules` whose `@paystage/*` links leave the checkout (the reported case);
 *   - a shared tree whose links happen to look right (the install itself is the tell);
 *   - a fresh worktree with no workspace build, where typecheck fails as "Cannot find module";
 *   - a prepared tree, where nothing is reported and preparation does nothing.
 *
 * The "prepare" cases use a fake runner: they assert the commands and that a foreign link is removed
 * instead of installed through, not that npm works.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  foreignModuleLinks,
  installIsLocal,
  prepareWorkspace,
  typecheckProblems,
  unbuiltPackages,
  workspaceLinks,
  workspacePackages,
} from "./prepush-typecheck.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const made = [];

/** A writable scratch directory: the OS temp dir first, then the repo's own tmp/. */
function scratch(prefix) {
  for (const base of [tmpdir(), join(ROOT, "tmp")]) {
    try {
      mkdirSync(base, { recursive: true });
      const dir = mkdtempSync(join(base, prefix));
      made.push(dir);
      return dir;
    } catch {
      /* /work/tmp is not writable from every sandbox */
    }
  }
  throw new Error("no writable temp directory");
}

test.afterEach?.(() => {});
process.on("exit", () => {
  while (made.length) rmSync(made.pop(), { recursive: true, force: true });
});

/** A minimal checkout: a root manifest declaring `packages/*`, one typechecked package, one link. */
function fixture({ packages = ["policy"], typecheck = true, build = true, typed = true } = {}) {
  const root = scratch("prepush-typecheck-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", workspaces: ["packages/*"] }));
  for (const name of packages) {
    const dir = join(root, "packages", name);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: `@paystage/${name}`,
        ...(typed ? { types: "dist/index.d.ts" } : {}),
        scripts: { ...(typecheck ? { typecheck: "tsc --noEmit" } : {}), ...(build ? { build: "tsc" } : {}) },
      }),
    );
    writeFileSync(join(dir, "src", "index.ts"), "export const x = 1;\n");
  }
  mkdirSync(join(root, "node_modules", "@paystage"), { recursive: true });
  return root;
}

/** Point `@paystage/<name>` at `target`, the way npm's workspace links do. */
function link(root, name, target) {
  const path = join(root, "node_modules", "@paystage", name);
  rmSync(path, { recursive: true, force: true });
  symlinkSync(target, path, "dir");
}

function build(root, name) {
  mkdirSync(join(root, "packages", name, "dist"), { recursive: true });
  writeFileSync(join(root, "packages", name, "dist", "index.d.ts"), "export declare const x: number;\n");
}

test("workspacePackages reads packages/* from the root manifest", () => {
  const root = fixture({ packages: ["policy", "pass"] });
  assert.deepEqual(workspacePackages(root), ["packages/pass", "packages/policy"]);
});

test("a link that leaves the checkout is reported with where it points", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  link(root, "policy", join(other, "policy"));
  assert.match(typecheckProblems(root).join("\n"), /@paystage\/policy resolves to .*outside this checkout/);
});

test("a shared node_modules is reported even when the package links look local", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  /* The main checkout's tree, containing a link that points back into our package. */
  mkdirSync(join(other, "node_modules", "@paystage"), { recursive: true });
  symlinkSync(join(root, "packages", "policy"), join(other, "node_modules", "@paystage", "policy"), "dir");
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  symlinkSync(join(other, "node_modules"), join(root, "node_modules"), "dir");
  assert.equal(installIsLocal(root).local, false);
  assert.match(typecheckProblems(root).join("\n"), /node_modules is a link to .*outside this checkout/);
});

test("a workspace package with no dist/ is reported", () => {
  const root = fixture();
  link(root, "policy", join(root, "packages", "policy"));
  assert.deepEqual(unbuiltPackages(root), ["packages/policy"]);
  assert.match(typecheckProblems(root).join("\n"), /workspace packages with no dist\/: packages\/policy/);
});

test("a package with no build script needs no dist", () => {
  const root = fixture({ build: false });
  link(root, "policy", join(root, "packages", "policy"));
  assert.deepEqual(unbuiltPackages(root), []);
});

test("a build-only typed package needs its dist even without its own typecheck script", () => {
  const root = fixture({ packages: ["guard"], typecheck: false, build: true });
  link(root, "guard", join(root, "packages", "guard"));
  assert.deepEqual(unbuiltPackages(root), ["packages/guard"]);
  assert.match(typecheckProblems(root).join("\n"), /workspace packages with no dist\/: packages\/guard/);
});

test("a package whose build emits no types needs no dist", () => {
  const root = fixture({ packages: ["skill"], typecheck: false, build: true, typed: false });
  link(root, "skill", join(root, "packages", "skill"));
  assert.deepEqual(unbuiltPackages(root), []);
});

test("a dist older than its sources is reported as needing a build", () => {
  const root = fixture();
  link(root, "policy", join(root, "packages", "policy"));
  build(root, "policy");
  const old = new Date("2020-01-01T00:00:00Z");
  utimesSync(join(root, "packages", "policy", "dist", "index.d.ts"), old, old);
  utimesSync(join(root, "packages", "policy", "dist"), old, old);
  assert.deepEqual(unbuiltPackages(root), ["packages/policy"]);
});

test("a local install, local links and a built workspace report nothing", () => {
  const root = fixture();
  link(root, "policy", join(root, "packages", "policy"));
  build(root, "policy");
  assert.deepEqual(typecheckProblems(root), []);
});

test("a missing link is named", () => {
  const root = fixture({ packages: ["policy", "pass"] });
  link(root, "policy", join(root, "packages", "policy"));
  build(root, "policy");
  assert.deepEqual(workspaceLinks(root).missing, ["pass"]);
  assert.match(typecheckProblems(root).join("\n"), /not linked here: @paystage\/pass/);
});

test("prepare removes the foreign link, installs locally and builds, in that order", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  symlinkSync(join(other, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(other, "node_modules", "@paystage"), { recursive: true });
  symlinkSync(join(other, "policy"), join(other, "node_modules", "@paystage", "policy"), "dir");

  const commands = [];
  const run = (command, args) => {
    commands.push([command, ...args].join(" "));
    if (command === "npm" && args[0] === "ci") {
      /* What a local install leaves behind: real links into this checkout. */
      rmSync(join(root, "node_modules"), { recursive: true, force: true });
      mkdirSync(join(root, "node_modules", "@paystage"), { recursive: true });
      symlinkSync(join(root, "packages", "policy"), join(root, "node_modules", "@paystage", "policy"), "dir");
    }
    if (command === "npm" && args[0] === "run") build(root, "policy");
    return { status: 0, output: "" };
  };

  const prepared = prepareWorkspace(root, { run });
  assert.deepEqual(commands, ["npm ci --ignore-scripts --no-audit --no-fund", "npm run build --silent"]);
  assert.equal(prepared.ok, true);
  assert.deepEqual(foreignModuleLinks(root), []);
});

test("prepare repairs a local node_modules whose package link leaves the checkout", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  mkdirSync(join(other, "packages", "policy"), { recursive: true });
  link(root, "policy", join(other, "packages", "policy"));

  const commands = [];
  const run = (command, args) => {
    commands.push([command, ...args].join(" "));
    if (command === "npm" && args[0] === "ci") {
      rmSync(join(root, "node_modules"), { recursive: true, force: true });
      mkdirSync(join(root, "node_modules", "@paystage"), { recursive: true });
      symlinkSync(join(root, "packages", "policy"), join(root, "node_modules", "@paystage", "policy"), "dir");
    }
    if (command === "npm" && args[0] === "run") build(root, "policy");
    return { status: 0, output: "" };
  };

  const prepared = prepareWorkspace(root, { run });
  assert.deepEqual(commands, ["npm ci --ignore-scripts --no-audit --no-fund", "npm run build --silent"]);
  assert.equal(prepared.ok, true);
  assert.deepEqual(typecheckProblems(root), []);
});

test("a failed install stops before the build and says so", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  symlinkSync(join(other, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(other, "node_modules"), { recursive: true });

  const commands = [];
  const run = (command, args) => {
    commands.push([command, ...args].join(" "));
    return { status: 1, output: "npm error offline" };
  };
  const prepared = prepareWorkspace(root, { run });
  assert.deepEqual(commands, ["npm ci --ignore-scripts --no-audit --no-fund"]);
  assert.equal(prepared.ok, false);
  assert.match(prepared.reason, /local install failed/);
});

test("a ready tree runs nothing", () => {
  const root = fixture();
  link(root, "policy", join(root, "packages", "policy"));
  build(root, "policy");
  const commands = [];
  const prepared = prepareWorkspace(root, {
    run: (command, args) => {
      commands.push([command, ...args].join(" "));
      return { status: 0, output: "" };
    },
  });
  assert.deepEqual(commands, []);
  assert.equal(prepared.ok, true);
});

test("foreignModuleLinks names only links that leave the checkout", () => {
  const root = fixture();
  const other = scratch("prepush-other-");
  mkdirSync(join(other, "node_modules"), { recursive: true });
  link(root, "policy", join(root, "packages", "policy"));
  assert.deepEqual(foreignModuleLinks(root), []);
  rmSync(join(root, "node_modules"), { recursive: true, force: true });
  symlinkSync(join(other, "node_modules"), join(root, "node_modules"), "dir");
  assert.deepEqual(foreignModuleLinks(root).map((entry) => entry.path), [join(root, "node_modules")]);
});

test("the pre-push hook runs this script for its typecheck stage, never a bare npm run typecheck", () => {
  const hook = readFileSync(join(ROOT, ".githooks", "pre-push"), "utf8");
  /* Comments explain the rule; only executable lines are the rule. */
  const code = hook
    .split("\n")
    .map((line) => line.replace(/(^|\s)#.*$/, ""))
    .join("\n");
  assert.match(code, /node scripts\/prepush-typecheck\.mjs/);
  assert.doesNotMatch(code, /npm run typecheck/);
});

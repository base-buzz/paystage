/**
 * The pre-push typecheck must resolve this checkout's own packages, not another checkout's (#1994).
 *
 * A lane worktree is often given dependencies by symlinking the main checkout's `node_modules`
 * (`wt-setup`, `lane-spawn`). That is fine for third-party packages and wrong for `@paystage/*`: npm's
 * workspace links point at `../../packages/<pkg>` *relative to the tree they were installed in*, so
 * from a lane they resolve to the main checkout's sources. Typecheck then compiles the lane against
 * whatever the main checkout happens to contain, and:
 *
 *   - a lane that merged current main sees type errors in packages it did not touch (the main
 *     checkout is stale), and every lane reaches for `--no-verify`; or
 *   - worse, a lane's real type error is invisible because the main checkout has no error.
 *
 * The second half is that typecheck reads `@paystage/*` through `dist/*.d.ts` (the packages' `types`
 * field), so it is only meaningful after `npm run build` in the same tree. A fresh lane has no
 * `dist/` at all, which fails as "Cannot find module '@paystage/x402-guard'" — a typecheck that says
 * nothing about the commit.
 *
 * So the hook asks this module three questions before it trusts `npm run typecheck`:
 *
 *   1. Does `node_modules` (and every `@paystage/*` link in it) resolve inside this checkout?
 *   2. Has every workspace package that typecheck reads been built here (`dist/` present)?
 *   3. If not, can it be prepared here (install + build), and did the preparation work?
 *
 * It never prepares silently: `prepareWorkspace` returns what it ran (or why it refused), and the hook
 * prints it. It is a library so the rules are testable without a 1.2 GB install.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";

/** Workspace directories declared by the root manifest (`workspaces`, default `packages/*`). */
export function workspacePackages(root) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return [];
  }
  const patterns = Array.isArray(manifest.workspaces)
    ? manifest.workspaces
    : Array.isArray(manifest.workspaces?.packages)
      ? manifest.workspaces.packages
      : [];
  const found = [];
  for (const pattern of patterns) {
    const match = /^([^*]+)\/\*$/.exec(pattern);
    if (!match) {
      if (existsSync(join(root, pattern, "package.json"))) found.push(pattern);
      continue;
    }
    const parent = join(root, match[1].trim());
    let entries = [];
    try {
      entries = readdirSync(parent, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const rel = join(match[1].trim(), entry.name);
      if (existsSync(join(root, rel, "package.json"))) found.push(rel);
    }
  }
  return found.sort();
}

/**
 * Every `@paystage/*` link in the root `node_modules` with where it really points.
 *
 * `inside: false` is the #1994 condition: the link leaves this checkout, so typecheck is reading
 * another tree's sources. `missing` is reported separately because it means the workspace was never
 * installed here at all.
 */
export function workspaceLinks(root) {
  const dir = join(root, "node_modules", "@paystage");
  let names = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return { dir, entries: [], missing: workspacePackages(root).map((rel) => rel.split("/")[1]), unreadable: true };
  }
  const entries = names.map((name) => {
    const link = join(dir, name);
    let target = null;
    try {
      target = realpathSync(link);
    } catch {
      /* a dangling link: target stays null and inside stays false */
    }
    const inside = target !== null && (target === root || target.startsWith(`${root}/`));
    return { name, link, target, inside };
  });
  const linked = new Set(names);
  const missing = workspacePackages(root)
    .map((rel) => rel.split("/")[1])
    .filter((name) => !linked.has(name));
  return { dir, entries, missing, unreadable: false };
}

/** The workspace packages typecheck reads: those with a `typecheck` script (the ones in the root script). */
export function typecheckedPackages(root) {
  const out = [];
  for (const rel of workspacePackages(root)) {
    try {
      const manifest = JSON.parse(readFileSync(join(root, rel, "package.json"), "utf8"));
      if (manifest.scripts?.typecheck) out.push({ rel, name: manifest.name, dir: join(root, rel), manifest });
    } catch {
      /* an unreadable manifest is not this check's failure to report */
    }
  }
  return out;
}

/** Newest mtime under a file or directory (0 when it does not exist). */
function newestMtime(path) {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  let entries = [];
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    return newest;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const sub = newestMtime(join(path, entry.name));
    if (sub > newest) newest = sub;
  }
  return newest;
}

/** The newest mtime of a package's build inputs: `src/`, its manifest and tsconfig. */
function sourceMtime(root, rel) {
  let newest = newestMtime(join(root, rel, "src"));
  for (const file of ["package.json", "tsconfig.json"]) {
    const mtime = newestMtime(join(root, rel, file));
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

/**
 * Workspace packages whose `dist/` is missing or older than its sources, so a typecheck would read
 * a stale or absent `.d.ts`.
 *
 * Any package that declares `types`/`typings` and has a build script is included, not only the ones
 * with their own `typecheck` script: `@paystage/mcp` reads `@paystage/x402-guard`'s `.d.ts` and
 * `@paystage/x402-guard` is not in the root typecheck list. A package whose build emits no types
 * (e.g. `@paystage/skill`'s no-op build) is not required to have a `dist/`.
 *
 * `dist` is gitignored, so this is every package in a fresh worktree; a lane that merged main has
 * `dist/` from before the merge, so freshness is checked too and not just existence. The hook's
 * answer is to build once, not to skip: a typecheck without it is the "Cannot find module" noise
 * that trained everyone to bypass the hook.
 */
export function unbuiltPackages(root) {
  const out = [];
  for (const rel of workspacePackages(root)) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join(root, rel, "package.json"), "utf8"));
    } catch {
      continue;
    }
    if (!manifest.scripts?.build) continue;
    if (!manifest.types && !manifest.typings) continue;
    const dist = join(root, rel, "dist");
    if (!existsSync(dist) || newestMtime(dist) < sourceMtime(root, rel)) out.push(rel);
  }
  return out;
}

/**
 * Is this `node_modules` this checkout's own install?
 *
 * A symlinked root `node_modules` is the shared-tree case even when the `@paystage` links under it
 * happen to look right, so it is reported as not local with the directory it points at.
 */
export function installIsLocal(root) {
  const modules = join(root, "node_modules");
  if (!existsSync(modules)) return { local: false, reason: "no node_modules in this worktree" };
  let target;
  try {
    target = realpathSync(modules);
  } catch {
    return { local: false, reason: "node_modules is a dangling link" };
  }
  const inside = target === root || target.startsWith(`${root}/`);
  return inside
    ? { local: true, target }
    : { local: false, reason: `node_modules is a link to ${target}, outside this checkout`, target };
}

/** One sentence per problem, empty when the typecheck can be trusted. */
export function typecheckProblems(root) {
  const problems = [];
  const install = installIsLocal(root);
  if (!install.local) problems.push(install.reason);
  const links = workspaceLinks(root);
  for (const entry of links.entries) {
    if (!entry.inside) {
      const shown = entry.target === null ? "a dangling link" : entry.target;
      problems.push(`@paystage/${entry.name} resolves to ${shown}, outside this checkout`);
    }
  }
  if (links.missing.length) problems.push(`not linked here: ${links.missing.map((n) => `@paystage/${n}`).join(", ")}`);
  const unbuilt = unbuiltPackages(root);
  if (unbuilt.length) problems.push(`workspace packages with no dist/: ${unbuilt.join(", ")}`);
  return problems;
}

/**
 * `node_modules` symlinks that point outside this checkout, at the root and one level into each
 * workspace package. These are removed before a local install: `npm ci` through a symlink would
 * write into the other checkout, which is the one thing this must never do.
 */
export function foreignModuleLinks(root) {
  const candidates = [join(root, "node_modules")];
  for (const rel of workspacePackages(root)) candidates.push(join(root, rel, "node_modules"));
  const foreign = [];
  for (const path of candidates) {
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      continue;
    }
    if (!stat.isSymbolicLink()) continue;
    let target = null;
    try {
      target = realpathSync(path);
    } catch {
      target = null;
    }
    const inside = target !== null && (target === root || target.startsWith(`${root}/`));
    if (!inside) foreign.push({ path, target: target ?? readlinkSync(path) });
  }
  return foreign;
}

/**
 * Prepare the checkout for its own typecheck: replace shared dependency links with a local install,
 * then build the workspace once. Returns the commands run and their results; never throws.
 *
 * The install is `npm ci` (the lockfile is the source) rather than a copy of someone's tree, because
 * the whole defect is a tree that belongs to another checkout. When it cannot run (offline, no npm)
 * the reason is returned and the caller reports it instead of pretending.
 */
export function prepareWorkspace(root, { run = defaultRun, env = process.env, remove = rmSync } = {}) {
  const steps = [];
  const install = installIsLocal(root);
  const links = workspaceLinks(root);
  /* A local `node_modules` can still carry `@paystage/*` links into another checkout (or miss some),
     so the install is only trusted when the links under it resolve here too. */
  const needsInstall = !install.local || links.missing.length > 0 || links.entries.some((entry) => !entry.inside);
  if (needsInstall) {
    for (const link of foreignModuleLinks(root)) {
      /* A symlink is the link itself; removing it can never delete the tree it points at. */
      remove(link.path, { recursive: false, force: true });
      steps.push({ command: `unlink ${link.path} -> ${link.target}`, status: 0, output: "" });
    }
    const result = run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], root, env);
    steps.push({ command: "npm ci --ignore-scripts", ...result });
    if (result.status !== 0) return { ok: false, steps, reason: "the local install failed" };
  }
  if (unbuiltPackages(root).length) {
    const result = run("npm", ["run", "build", "--silent"], root, env);
    steps.push({ command: "npm run build", ...result });
    if (result.status !== 0) return { ok: false, steps, reason: "the workspace build failed" };
  }
  const problems = typecheckProblems(root);
  return problems.length
    ? { ok: false, steps, reason: problems.join("; ") }
    : { ok: true, steps, reason: null };
}

function defaultRun(command, args, cwd, env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", stdio: "pipe", timeout: 30 * 60_000 });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n"),
  };
}

/** Resolve a path argument the way the hook passes it (default: the current directory). */
export function rootFromArg(argv, cwd = process.cwd()) {
  const value = argv.find((arg) => !arg.startsWith("--")) ?? ".";
  return isAbsolute(value) ? value : join(cwd, value);
}

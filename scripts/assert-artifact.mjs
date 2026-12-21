#!/usr/bin/env node
/**
 * Assert that the artifact on npm is the artifact in the repo.
 *
 * Written after mcp.so showed five tools and was right: `@paystage/mcp@0.3.5` on npm registered five
 * while the repo registered nine, because the published tarball was built from an older commit and had
 * no `dist/tools.js` at all. Every check we had — tests, typecheck, the conformance kit — ran against
 * the working tree or the hosted endpoint. Nothing opened the tarball.
 *
 *   node scripts/assert-artifact.mjs @paystage/mcp 0.4.0
 *   node scripts/assert-artifact.mjs @paystage/mcp --latest
 *   node scripts/assert-artifact.mjs @paystage/mcp --latest --pending-ok
 *
 * Exit 0 pass · 1 mismatch · 2 unable to check (which is not a pass)
 *
 * `--pending-ok` is for the daily cadence and nothing else: it treats "this package has never been published" as a skip
 * rather than a failure. Without it, merging a package before its first release turns the cadence red every day for as
 * long as the merge is older than the publish — which is exactly what @paystage/x402-guarded-client did from 2026-11-28.
 * The release workflow must never pass it: there, "never published" is the whole point of the release.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareDistTrees } from "./lib/artifact-dist.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = process.argv[2];
const versionArg = process.argv[3] ?? "--latest";

if (!pkg) {
  console.error("usage: assert-artifact.mjs <package> <version|--latest>");
  process.exit(2);
}

const problems = [];
const passed = [];

const local = JSON.parse(readFileSync(join(ROOT, "packages", pkg.replace("@paystage/", ""), "package.json"), "utf8"));

// npm's registry lagged about four minutes behind a successful publish once, which is exactly long
// enough to declare a good release broken. `--wait` retries the version lookup instead of inventing a
// failure; anything longer than that is a real problem, not propagation.
const pendingOk = process.argv.includes("--pending-ok");
const waitArg = process.argv.indexOf("--wait");
const waitSeconds = waitArg > 0 ? Number(process.argv[waitArg + 1] ?? 0) : 0;

function npmVersion() {
  return execFileSync("npm", ["view", pkg, "version"], { encoding: "utf8" }).trim();
}

/** True when npm answers 404/E404 for the package itself — unpublished, not unreachable. */
function neverPublished() {
  try {
    npmVersion();
    return false;
  } catch (error) {
    const text = String(error?.stderr ?? "") + String(error?.stdout ?? "") + String(error?.message ?? "");
    return /E404|404 Not Found|is not in this docs/registry/i.test(text);
  }
}

function resolveVersion() {
  if (versionArg !== "--latest") return versionArg;
  if (neverPublished()) {
    if (pendingOk) {
      console.log(`assert-artifact: ${pkg} has never been published — skipped (pending first release)`);
      process.exit(0);
    }
    console.error(`assert-artifact: ${pkg} is not on npm at all, so there is no artifact to compare`);
    process.exit(1);
  }
  const deadline = Date.now() + waitSeconds * 1000;
  let seen = npmVersion();
  while (seen !== local.version && Date.now() < deadline) {
    execFileSync("sleep", ["20"]);
    seen = npmVersion();
  }
  return seen;
}

const version = resolveVersion();

if (version !== local.version) {
  problems.push(`npm latest is ${version}; the repo is ${local.version} — the next release has not shipped, or shipped and was not tagged`);
} else {
  passed.push(`version ${version} matches the repo`);
}

const dir = mkdtempSync(join(tmpdir(), "artifact-"));
try {
  /**
   * Retry the pack: the release publishes and then immediately asks npm for the artifact, and the registry is not one
   * machine. The first run after publishing preflight@0.5.1 failed here with a bare `npm pack` exit 1 while the version
   * was already visible a minute later — a race, not a defect. Three attempts, ten seconds apart, is enough for
   * propagation and short enough that a genuinely missing tarball still fails the release.
   */
  let packed = false;
  for (let attempt = 1; attempt <= 3 && !packed; attempt += 1) {
    try {
      execFileSync("npm", ["pack", `${pkg}@${version}`, "--silent"], { cwd: dir, encoding: "utf8", timeout: 120_000 });
      packed = true;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolveWait) => setTimeout(resolveWait, 10_000));
    }
  }
  const tarball = readdirSync(dir).find((f) => f.endsWith(".tgz"));
  if (!tarball) {
    console.error("assert-artifact: npm pack produced no tarball");
    process.exit(2);
  }
  execFileSync("tar", ["xzf", tarball], { cwd: dir });

  const pkgDir = join(dir, "package");
  const shipped = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));

  // 1. The tarball must carry what the repo declares as exports — a subpath the hosted Worker imports
  //    was silently missing from 0.3.5.
  for (const key of Object.keys(local.exports ?? {})) {
    if (!shipped.exports?.[key]) problems.push(`published package is missing exports["${key}"]`);
  }
  if (Object.keys(local.exports ?? {}).length > 0 && problems.length === 0) {
    passed.push(`exports match (${Object.keys(local.exports).join(", ")})`);
  }

  // 2. For the MCP package, the registered tool count is the claim every listing repeats.
  if (pkg === "@paystage/mcp") {
    const src = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
    const block = src.slice(src.indexOf("export const TOOL_NAMES"), src.indexOf("] as const", src.indexOf("export const TOOL_NAMES")));
    const expected = [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);

    let registered = [];
    try {
      const built = readFileSync(join(pkgDir, "dist/tools.js"), "utf8");
      registered = [...built.matchAll(/registerTool\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
    } catch {
      problems.push("published package has no dist/tools.js — it predates the shared registration");
    }

    const missing = expected.filter((t) => !registered.includes(t));
    if (missing.length > 0) {
      problems.push(`published package registers ${registered.length} tools; source declares ${expected.length} (missing ${missing.join(", ")})`);
    } else if (registered.length > 0) {
      passed.push(`published package registers all ${registered.length} tools`);
    }
  }
  // 3. A reused version must carry the same CODE (#162).
  //
  // `@paystage/preflight@0.4.3` was published for a metadata change; the address fix then took the same version, npm
  // refused to republish, and the release reported success. This guard compared version numbers — 0.4.3 on both sides —
  // so the check that exists to catch "published ≠ repo" said everything was fine.
  //
  // The comparison is the `dist/` tree, hashed per file: that is what a consumer actually runs. package.json differs by
  // design (repository metadata, publish time) and is excluded; a missing or extra dist file is a difference worth
  // failing on, because it means the tarball was built from a different commit.
  if (version === local.version) {
    /**
     * The local side is the repo's own `dist/`, not a second `npm pack`.
     *
     * Packing again meant this check needed a build in the asserting job, and it failed in the release with "a local
     * `npm pack` produced no dist/" — the check reporting on its own environment instead of on the artifact. `dist/` is
     * what the build produces and what `files` in package.json ships; comparing it directly answers the question asked.
     */
    const packageDir = join(ROOT, "packages", local.name.replace(/^@[^/]+\//, ""));

    const hashDir = (root) => {
      const out = new Map();
      const walk = (rel) => {
        const abs = join(root, rel);
        let entries = [];
        try {
          entries = readdirSync(abs, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const next = rel === "" ? entry.name : `${rel}/${entry.name}`;
          if (entry.isDirectory()) walk(next);
          else out.set(next, createHash("sha256").update(readFileSync(join(root, next))).digest("hex"));
        }
      };
      walk("dist");
      return out;
    };

    const shippedDist = hashDir(pkgDir);
    const localDist = hashDir(packageDir);

    /**
     * A package that ships no `dist/` is not failing this check.
     *
     * `@paystage/skill` publishes markdown; `files: ["SKILL.md", "README.md"]` and `build` is a no-op. Comparing dist
     * trees for it asks a question the package never answers, and the first run reported "no local dist/" — an alarm
     * about the check, not the artifact.
     */
    const shipsDist = (local.files ?? []).some((entry) => String(entry).startsWith("dist")) || local.main !== undefined;
    if (!shipsDist) {
      passed.push("ships no dist/ — nothing to compare");
    } else if (localDist.size === 0) {
      problems.push(`no local dist/ in packages/${local.name.replace(/^@[^/]+\//, "")} — build before asserting, or the check reports on its own environment`);
    } else if (shippedDist.size === 0) {
      problems.push("the published tarball has no dist/ — nothing a consumer can run");
    } else {
      /**
       * Compare the sets, not just the intersection (#986).
       *
       * The build's `dist/` also contains `.map` files that `files` in package.json excludes, so a naive set comparison
       * reported 17 differences on a package whose shipped code was identical — a false alarm of exactly the kind that gets
       * a guard switched off. Applying the package's own `files` filter first is what makes the two sides comparable: the
       * tarball is what npm packed from this tree, so the expected shipped set is the local tree minus what `files` excludes.
       *
       * The intersection-only version this replaces could not see a module that exists in this build but not in the tarball
       * (a feature npm had not shipped yet), nor one still on npm but deleted here. Both are "published ≠ repo" and both let
       * a stale release look green.
       */
      const { missing, extra, differing, compared } = compareDistTrees({
        shippedDist,
        localDist,
        files: local.files ?? [],
      });
      if (missing.length + extra.length + differing.length > 0) {
        const names = (list, label) =>
          list.length === 0 ? [] : [`${label}: ${list.slice(0, 3).join(", ")}${list.length > 3 ? `, +${list.length - 3} more` : ""}`];
        problems.push(
          `version ${version} is already published but its dist/ differs from this build (${[
            ...names(differing, "changed"),
            ...names(missing, "only in this build"),
            ...names(extra, "only on npm"),
          ].join("; ")}) — bump the version; npm will refuse a republish and the release will look successful`,
        );
      } else {
        passed.push(`published dist/ matches this build (${compared} file(s) compared)`);
      }
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

for (const p of passed) console.log(`  ok    ${p}`);
for (const p of problems) console.log(`  FAIL  ${p}`);
console.log(problems.length === 0 ? `\nartifact: ${pkg}@${version} is what the repo says` : `\nartifact: ${problems.length} mismatch(es) in ${pkg}@${version}`);
process.exit(problems.length === 0 ? 0 : 1);

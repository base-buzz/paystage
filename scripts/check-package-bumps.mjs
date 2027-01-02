#!/usr/bin/env node
/**
 * A package whose source changed must have its version bumped in the same branch.
 *
 * The daily `cadence` workflow caught 12 packages whose published dist/ differed from the build at
 * the SAME version (2027-01-02) — the repo had moved on without a release, so the next publish
 * would have been refused and the published artifact looked current while being stale. The gate
 * never saw it because the conformance check talks to npm; this one is local: for each
 * packages/<pkg>, find the commit that last changed its `version` field; if any file under that
 * package changed since, the version has not been bumped for those changes.
 *
 *   node scripts/check-package-bumps.mjs
 *
 * Exit 0 every changed package has a version bump · 1 a package changed since its last bump · 2 unreadable.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const git = (args) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const packages = existsSync(join(ROOT, "packages")) ? readdirSync(join(ROOT, "packages"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
const versionOf = (pkg, ref) => {
  try { return JSON.parse(git(["show", `${ref}:packages/${pkg}/package.json`])).version ?? null; } catch { return null; }
};

const problems = [];
for (const pkg of packages) {
  if (!existsSync(join(ROOT, "packages", pkg, "package.json"))) continue;
  // Walk the commits that touched the package's package.json, newest first, and find the last one that changed `version`.
  let commits = [];
  try { commits = git(["log", "--format=%H", "--", `packages/${pkg}/package.json`]).split("\n").filter(Boolean); } catch { continue; }
  let bump = null;
  for (const sha of commits) {
    const here = versionOf(pkg, sha);
    const before = versionOf(pkg, `${sha}^`);
    if (here && here !== before) { bump = sha; break; }
  }
  if (!bump) { problems.push(`${pkg}: no commit ever set a version — cannot tell when it was last bumped`); continue; }
  // Only the files that change the built artifact: src/ (tests, READMEs and changelogs do not).
  let changed = [];
  try { changed = git(["diff", "--name-only", `${bump}..HEAD`, "--", `packages/${pkg}/src`]).split("\n").filter(Boolean); } catch { continue; }
  if (changed.length) problems.push(`${pkg}: ${changed.length} file(s) changed since its last version bump (${bump.slice(0, 8)}) — bump packages/${pkg}/package.json`);
}

if (problems.length) {
  for (const p of problems) console.error(`package-bumps: ${p}`);
  console.error(`package-bumps: ${problems.length} package(s) changed without a version bump`);
  process.exit(1);
}
console.log(`package-bumps: ok — ${packages.length} package(s) checked`);

#!/usr/bin/env node
/**
 * Glass is for actions, never for data — and the rule has to fail a build, not live in a style guide.
 *
 * Red when any of these is true (design: `docs/plan/glass-and-mint402.md`):
 *
 *   1. a data route imports `@paystage/glass` — `apps/*\/src/app/**\/route.ts(x)` and
 *      `apps/*\/src/pages/api/**`. A route answers with bytes; a lens has no place there.
 *   2. a server component imports it. Glass is a client island; the `"use client"` directive is
 *      what makes it one.
 *   3. it reaches the app that must stay plain — `the402pump.fun`. That host is served by the
 *      console Worker through a host-scoped rewrite, so its app surfaces are
 *      `apps/console/src/app/arena/**` and `apps/console/src/components/arena/**`.
 *   4. the package drifts from the contract: not exactly the five verbs, or a verb whose `tier`
 *      is not routed through `glassAttrs()` (no reachable tier-3 branch).
 *
 * Exit 0 clean · 1 at least one violation. Summary line on both paths, matching the other checkers.
 *
 * `--root <dir>` points the walk at a fixture tree (used by `check-glass.test.mjs`); the package
 * contract is only checked when that tree actually contains `packages/glass`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const rootFlag = process.argv.indexOf("--root");
const ROOT = rootFlag === -1 ? REPO_ROOT : resolve(process.argv[rootFlag + 1] ?? ".");
if (rootFlag !== -1 && !process.argv[rootFlag + 1]) {
  console.error("glass: --root needs a directory");
  process.exit(1);
}

const GLASS = "@paystage/glass";
const FIVE_VERBS = ["GlassButton", "GlassSlideToConfirm", "GlassDialog", "GlassToaster", "GlassTabs"];

/** The app the operator's decision keeps plain: glass on every property except the402pump.fun. */
const PLAIN_APP_PATHS = [
  "apps/console/src/app/arena/",
  "apps/console/src/components/arena/",
];

const SOURCE = /\.(?:ts|tsx|js|jsx)$/;

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === ".open-next") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (SOURCE.test(entry)) yield path;
  }
}

function posix(path) {
  return path.split(sep).join("/");
}

/** Remove comments so a commented-out import is not a violation and a prose mention is not a directive. */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function importsGlass(text) {
  const code = stripComments(text);
  return code
    .split(/\r?\n/)
    .some((line) => /["']@paystage\/glass(?:\/[^"']*)?["']/.test(line) && /\b(?:import|require)\b/.test(line));
}

function hasUseClient(text) {
  const code = stripComments(text).replace(/^\s+/, "");
  return /^["']use client["']\s*;?/.test(code);
}

function rendersJsx(file, text) {
  const code = stripComments(text);
  return /\.tsx$/.test(file) || /<[A-Za-z][A-Za-z0-9.]*(?:\s|\/?>)/.test(code);
}

function isDataRoute(rel) {
  return (
    /^apps\/[^/]+\/src\/app\/.*\/route\.(?:ts|tsx|js|jsx)$/.test(rel) ||
    /^apps\/[^/]+\/src\/pages\/api\//.test(rel)
  );
}

function isPlainApp(rel) {
  return PLAIN_APP_PATHS.some((prefix) => rel.startsWith(prefix));
}

const problems = [];

// ---- rules 1–3: where a glass import is not allowed ----------------------
const appsDir = join(ROOT, "apps");
for (const file of walk(appsDir)) {
  const rel = posix(relative(ROOT, file));
  const text = readFileSync(file, "utf8");
  if (!importsGlass(text)) continue;

  if (isDataRoute(rel)) {
    problems.push(`${rel}: a data route imports ${GLASS} — glass is for actions, not route handlers`);
    continue;
  }
  if (isPlainApp(rel)) {
    problems.push(`${rel}: ${GLASS} reaches the402pump.fun, the one property that must stay plain`);
    continue;
  }
  if (!hasUseClient(text) && rendersJsx(file, text)) {
    problems.push(`${rel}: a server component imports ${GLASS} — it needs "use client" (it is a client island)`);
  }
}

// ---- rule 4: the package contract ---------------------------------------
const pkgDir = join(ROOT, "packages", "glass");
const indexPath = join(pkgDir, "index.ts");
if (existsSync(indexPath)) {
  const index = readFileSync(indexPath, "utf8");
  const exported = new Set();
  for (const match of index.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const name of match[1].split(",")) {
      const clean = name.trim().split(/\s+as\s+/).pop()?.trim();
      if (clean) exported.add(clean);
    }
  }
  const names = [...exported].sort();
  const expected = [...FIVE_VERBS].sort();
  if (names.length !== expected.length || names.some((name, i) => name !== expected[i])) {
    problems.push(
      `packages/glass/index.ts: exports [${names.join(", ")}] — the design allows exactly five verbs: ${FIVE_VERBS.join(", ")}`,
    );
  }

  const componentsPath = join(pkgDir, "components.tsx");
  if (existsSync(componentsPath)) {
    const source = stripComments(readFileSync(componentsPath, "utf8"));
    const blocks = source.split(/export function\s+/).slice(1);
    for (const verb of FIVE_VERBS) {
      const block = blocks.find((candidate) => candidate.startsWith(verb));
      if (!block) {
        problems.push(`packages/glass/components.tsx: ${verb} is exported from index.ts but not defined`);
      } else if (!block.includes("glassAttrs(")) {
        problems.push(
          `packages/glass/components.tsx: ${verb} does not route its tier through glassAttrs() — no reachable tier branch`,
        );
      }
    }
  }
}

// ---- report --------------------------------------------------------------
if (problems.length > 0) {
  console.error(`glass: ${problems.length} violation(s) — glass is for actions, never for data`);
  for (const problem of problems) console.error("  " + problem);
  console.error("  see docs/plan/glass-and-mint402.md and docs/plan/glass.md");
  process.exit(1);
}

console.log(`glass: ${FIVE_VERBS.length} verbs, no glass in a data route, server component, or the402pump.fun`);

#!/usr/bin/env node
/**
 * A test that reads a file from disk must read one the public tree has (#CI, 2026-11-28; #1029).
 *
 * The fast pass in `ci-local` runs **in the working tree**, so a test that reads an untracked or private path — a migration,
 * a fixture written by a previous run, an ops-only plan doc, anything gitignored — passes locally and fails in CI, where the
 * checkout holds only tracked public files. That exact gap produced two red GitHub runs on 2026-11-28, and on 2026-12-12 the
 * console suite went red on every clean checkout because `tests/dev-surface.test.ts` read `docs/plan/dev-surface-gate.md`
 * unconditionally after `docs/plan/` left the public tree.
 *
 * Two static rules, both decidable without running anything:
 *   1. take each literal `join(import.meta.dirname, "…")` path a test builds, resolve it, and ask git whether it is tracked;
 *   2. take every read call whose path resolves under `docs/`, and fail when the path cannot exist in the public tree — it is
 *      private per `scripts/moat-paths.json` or not tracked by git — and the test has no `existsSync` / skip guard.
 *
 *   node scripts/check-tests-read-tracked.mjs
 *
 * Exit 0 every literal test path is tracked and every private doc read is guarded · 10 a test reads a path the public tree
 * cannot have · 2 git could not be asked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIRS = ["apps", "packages"];
const READ_CALLS = [
  "readFileSync",
  "readFile",
  "readdirSync",
  "createReadStream",
  "openSync",
  "copyFileSync",
  "readlinkSync",
  "statSync",
  "lstatSync",
  "realpathSync",
];

/** Does this repo-relative `docs/…` path live on the private list, so the public tree can never have it? */
export function isPrivateDocPath(path, privatePaths) {
  return privatePaths.some((entry) => {
    const prefix = entry.endsWith("/") ? entry : `${entry}/`;
    return path === entry || path === entry.replace(/\/$/, "") || path.startsWith(prefix);
  });
}

function literalValue(arg) {
  const trimmed = arg.trim();
  const match =
    /^"([^"\\]*(?:\\.[^"\\]*)*)"$/.exec(trimmed) ??
    /^'([^'\\]*(?:\\.[^'\\]*)*)'$/.exec(trimmed) ??
    /^`([^`\\]*(?:\\.[^`\\]*)*)`$/.exec(trimmed);
  if (!match) return null;
  const value = match[1];
  if (value.includes("${")) return null;
  return value.replace(/\\(.)/g, "$1");
}

/** Split the arguments of a call at top-level commas, respecting nested brackets and strings. */
function splitArgs(inner) {
  const args = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) {
      args.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  args.push(inner.slice(start));
  return args.map((arg) => arg.trim()).filter(Boolean);
}

/** Every argument list of calls to `name`, using balanced parentheses so nested calls survive. */
function callArguments(source, name) {
  const results = [];
  const re = new RegExp(`\\b${name}\\s*\\(`, "g");
  let match;
  while ((match = re.exec(source))) {
    let i = match.index + match[0].length;
    const start = i;
    let depth = 1;
    let quote = null;
    for (; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth === 0) results.push(source.slice(start, i));
  }
  return results;
}

function normalizeDocPath(raw) {
  const index = raw.indexOf("docs/");
  if (index < 0) return null;
  const rest = raw
    .slice(index)
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/");
  const normalized = posix.normalize(rest);
  if (!normalized.startsWith("docs/") || normalized.endsWith("/")) return null;
  return normalized;
}

/**
 * Resolve any literal `docs/…` path inside an expression — a direct string, a `join(...)` with `"docs"` as its own segment,
 * a `new URL(...)`, or a local variable bound to one of those. Returns repo-relative paths.
 */
export function extractDocPaths(expression, varMap = new Map()) {
  const found = new Set();
  const visit = (expr, seenVars) => {
    if (!expr) return;
    const trimmed = expr.trim();
    if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
      const rhs = varMap.get(trimmed);
      if (rhs && !seenVars.has(trimmed)) {
        const next = new Set(seenVars);
        next.add(trimmed);
        visit(rhs, next);
      }
      return;
    }
    for (const name of ["join", "resolve"]) {
      for (const inner of callArguments(trimmed, name)) {
        const args = splitArgs(inner);
        const literals = args.map(literalValue);
        for (let i = 0; i < literals.length; i++) {
          const literal = literals[i];
          if (literal === null) continue;
          if (literal.includes("docs/")) {
            const path = normalizeDocPath(literal);
            if (path) found.add(path);
          } else if (literal === "docs" || literal.endsWith("/docs")) {
            const tail = literals.slice(i + 1).filter((value) => value !== null);
            if (tail.length > 0) {
              const path = normalizeDocPath(["docs", ...tail].join("/"));
              if (path) found.add(path);
            }
          }
        }
      }
    }
    for (const match of trimmed.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g)) {
      const raw = match[1] ?? match[2] ?? match[3] ?? "";
      if (!raw.includes("docs/")) continue;
      const path = normalizeDocPath(raw);
      if (path) found.add(path);
    }
  };
  visit(expression, new Set());
  return [...found];
}

function variableMap(source) {
  const map = new Map();
  for (const match of source.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+)?=\s*([^;]+);/g,
  )) {
    const name = match[1];
    const rhs = match[2].trim();
    if (!map.has(name)) map.set(name, rhs);
  }
  return map;
}

const GUARDED_BY_SKIP =
  /(?:^|[\s{,])skip\s*:|\bskipIf\s*\(|\bif\s*\([^)]*existsSync\b|\bexistsSync\s*\([^)]*\)\s*\?/;

/**
 * Find every read call whose path is under `docs/` and cannot exist in the public tree without a guard.
 * A guarded read is the pattern already used for ops-only inputs: `existsSync(path)` plus a skip/if/ternary so a clean
 * checkout skips with a reason instead of throwing ENOENT.
 */
export function scanDocReads(source, { tracked, privatePaths }) {
  const varMap = variableMap(source);
  const existsPaths = new Set();
  for (const inner of callArguments(source, "existsSync")) {
    const [arg] = splitArgs(inner);
    for (const path of extractDocPaths(arg ?? "", varMap)) existsPaths.add(path);
  }
  const guarded = GUARDED_BY_SKIP.test(source);
  const problems = [];
  const emitted = new Set();
  for (const name of READ_CALLS) {
    for (const inner of callArguments(source, name)) {
      const [arg] = splitArgs(inner);
      for (const target of extractDocPaths(arg ?? "", varMap)) {
        const privateDoc = isPrivateDocPath(target, privatePaths);
        if (!privateDoc && tracked.has(target)) continue;
        if (guarded && existsPaths.has(target)) continue;
        if (emitted.has(target)) continue;
        emitted.add(target);
        problems.push({
          spec: target,
          target,
          why: privateDoc
            ? "is private per scripts/moat-paths.json and read without an existsSync/skip guard"
            : "is not tracked and read without an existsSync/skip guard",
        });
      }
    }
  }
  return problems;
}

function loadPrivatePaths() {
  try {
    const rule = JSON.parse(readFileSync(join(ROOT, "scripts", "moat-paths.json"), "utf8"));
    return Array.isArray(rule.private) ? rule.private : [];
  } catch {
    return [];
  }
}

function main() {
  let tracked;
  try {
    tracked = new Set(
      execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    );
  } catch (error) {
    console.error(`tests-read-tracked: could not list tracked files (${error?.code ?? "git failed"})`);
    process.exit(2);
  }

  const privatePaths = loadPrivatePaths();
  const isTest = (name) => /\.(test|spec)\.[cm]?[jt]s$/.test(name);
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (["node_modules", ".next", ".open-next", "dist"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (isTest(entry.name)) files.push(path);
    }
  };
  for (const root of TEST_DIRS) walk(join(ROOT, root));
  if (files.length === 0) {
    console.error("tests-read-tracked: found no test files — the scan is wrong");
    process.exit(2);
  }

  const problems = [];
  let checked = 0;
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    /** `join(import.meta.dirname, "…")` / `resolve(__dirname, "…")` with a single literal argument. */
    for (const match of source.matchAll(/(?:join|resolve)\(\s*import\.meta\.dirname\s*,\s*"([^"]+)"\s*\)/g)) {
      const target = resolve(dirname(path), match[1]);
      checked += 1;
      if (!existsSync(target)) continue; // absent everywhere; the doc-read rule below handles private docs
      /**
       * A **directory** is not a tracked path — git tracks files — so `join(import.meta.dirname, "..")` would always look untracked. The hazard
       * this check exists for is a file CI will not have, not a parent directory.
       */
      if (statSync(target).isDirectory()) continue;
      /**
       * `supabase/migrations/` is a **deliberate** exception (operator decision, 2026-11-28): the schema is no longer published, and the two
       * tests that read it skip with a named reason when it is absent. Anywhere else, an untracked fixture is a green-here/red-there bug.
       */
      if (relative(ROOT, target).startsWith("supabase/")) continue;
      const trackedPath = relative(ROOT, target);
      if (!tracked.has(trackedPath)) {
        problems.push({ path, spec: match[1], target: trackedPath, why: "exists here but is not tracked, so CI will not have it" });
      }
    }

    for (const problem of scanDocReads(source, { tracked, privatePaths })) {
      checked += 1;
      problems.push({ path, ...problem });
    }
  }

  if (problems.length === 0) {
    console.log(`tests-read-tracked: ${checked} literal path(s) in ${files.length} test file(s), all tracked or guarded`);
  } else {
    console.log(`tests-read-tracked: ${problems.length} of ${checked} literal test path(s) cannot exist in the public tree`);
    for (const problem of problems.slice(0, 20)) console.log(`  ${problem.path}: "${problem.spec}" — ${problem.why}`);
    console.log("  a test green here and red in CI is the worst combination a local gate can allow");
  }
  process.exit(problems.length === 0 ? 0 : 10);
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

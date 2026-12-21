#!/usr/bin/env node
/**
 * #1118 — no bare count field may sit beside a windowed one.
 *
 * A bare `transfers` next to a `transfers7d` invites the mixed-window sum this project has already
 * published once. The rule is simple: every key named exactly `transfers`, `payers`, `income`, `uptime`
 * or `calls` must name its window (`transfers7d`, `payers30d`, `income7dUsd`, `uptime72h`, `calls30d`),
 * **unless the artefact itself records why the key is definitionally windowless**.
 *
 * The recorded reason is a root-level `windowless` map on the JSON document:
 *
 *   {
 *     "windowless": {
 *       "rows[].uptime": "a disclosure status — published / not published / unknown — not a count"
 *     },
 *     "rows": [ { "uptime": "not published" } ]
 *   }
 *
 * The pattern uses `[]` for an array index (`rows[].uptime` matches `rows.0.uptime`,
 * `rows.1.uptime`, …). The reason travels with the artefact, so it is read at the point of the
 * exception and cannot drift into a silent allowlist elsewhere. A JSONL line carries its own
 * `windowless` map at the line's root.
 *
 *   node scripts/check-window-fields.mjs                 # exit 0 clean · 1 a bare window-less count · 2 unparseable
 *   node scripts/check-window-fields.mjs --root <dir>    # check another checkout (used by the test)
 *
 * Only committed artefacts are scanned: JSON/JSONL under the repo root, skipping `node_modules`,
 * `.git`, `.next` and `dist`. Static, no network, no clock.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The key names that must name a window unless the artefact records a reason. */
export const BARE_KEYS = Object.freeze(["transfers", "payers", "income", "uptime", "calls"]);

/** Directories that hold build output or dependencies, never a committed artefact. */
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "coverage", ".turbo"]);

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * The directories a reader's number can come from. Sealed research evidence under `docs/research-reports/`
 * is deliberately out of scope: it is an immutable snapshot, never a published count field.
 */
const DEFAULT_ROOTS = ["apps/console/public", "apps/console/src", "data"];

/** Render a path with array indices collapsed to `[]`, e.g. `rows[].uptime`. */
export function patternOf(parts) {
  let out = "";
  for (const part of parts) {
    if (typeof part === "number") out += "[]";
    else out += out === "" ? part : `.${part}`;
  }
  return out;
}

/** Every file under `root` ending in .json or .jsonl, minus build/dependency directories. */
export function artefactFiles(root, skip = SKIP_DIRS) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && /\.jsonl?$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(resolve(root));
  return files.sort();
}

/** The reason a document records for one key path, or null when it records none. */
export function recordedReason(document, pattern) {
  const map = document && typeof document === "object" ? document.windowless : null;
  if (!map || typeof map !== "object") return null;
  const reason = map[pattern];
  return typeof reason === "string" && reason.trim() !== "" ? reason : null;
}

/** Walk one parsed document and return its bare-key paths. */
export function bareKeyPaths(document, parts = [], out = []) {
  if (document === null || typeof document !== "object") return out;
  if (Array.isArray(document)) {
    document.forEach((value, index) => bareKeyPaths(value, [...parts, index], out));
    return out;
  }
  for (const [key, value] of Object.entries(document)) {
    const path = [...parts, key];
    if (BARE_KEYS.includes(key)) out.push({ pattern: patternOf(path), key });
    bareKeyPaths(value, path, out);
  }
  return out;
}

/**
 * Check one artefact file. Returns `{ problems, parseError }`; a parse error is fatal (exit 2) because
 * an artefact nobody can read is not a clean tree.
 */
export function inspectFile(file) {
  const text = readFileSync(file, "utf8");
  const problems = [];
  const documents = [];
  // A .json file may still be JSONL: `market-observatory.source.json` is one row per line with a .json
  // name. Try a single document first, then fall back to one document per non-empty line.
  try {
    documents.push(JSON.parse(text));
  } catch (singleError) {
    const lines = text.split("\n");
    const nonEmpty = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.trim() !== "");
    if (nonEmpty.length > 1) {
      const parsed = [];
      let failed = null;
      for (const { line, index } of nonEmpty) {
        try {
          parsed.push(JSON.parse(line));
        } catch (error) {
          failed = { line: index + 1, message: error instanceof Error ? error.message : String(error) };
          break;
        }
      }
      if (failed === null) return { problems, documents: parsed, parseError: null };
      return { problems, parseError: { file, line: failed.line, message: failed.message } };
    }
    return { problems, parseError: { file, line: null, message: singleError instanceof Error ? singleError.message : String(singleError) } };
  }
  for (const document of documents) {
    for (const { pattern, key } of bareKeyPaths(document)) {
      if (recordedReason(document, pattern) !== null) continue;
      problems.push({ file, pattern, key });
    }
  }
  return { problems, parseError: null };
}

/** Run the check over a root; exported so the test drives the same code CI does. */
export function checkRoot(root = ROOT) {
  const scoped = DEFAULT_ROOTS.map((dir) => join(root, dir)).filter((dir) => existsSync(dir));
  const files = (scoped.length > 0 ? scoped : [root]).flatMap((dir) => artefactFiles(dir));
  const problems = [];
  for (const file of files) {
    const result = inspectFile(file);
    if (result.parseError) return { files: files.length, problems, parseError: result.parseError };
    problems.push(...result.problems);
  }
  return { files: files.length, problems, parseError: null };
}

/** The window a bare key probably wants, as a hint only — the guard never guesses a window. */
function hintFor(key) {
  const examples = {
    transfers: "transfers7d",
    payers: "payers30d",
    income: "income7dUsd",
    uptime: "uptime72h",
    calls: "calls30d",
  };
  return `rename it to name its window (e.g. \`${examples[key]}\`) or record a \`windowless\` reason for this key path`;
}

/** CLI entry point. */
function main(argv) {
  const rootFlag = argv.indexOf("--root");
  const root = rootFlag === -1 ? ROOT : resolve(argv[rootFlag + 1] ?? "");
  if (rootFlag !== -1 && !argv[rootFlag + 1]) {
    console.error("check-window-fields: --root needs a directory");
    return 2;
  }

  const { files, problems, parseError } = checkRoot(root);

  if (parseError) {
    const where = parseError.line === null ? relative(root, parseError.file) : `${relative(root, parseError.file)}:${parseError.line}`;
    console.error(`check-window-fields: cannot parse ${where || parseError.file}: ${parseError.message}`);
    return 2;
  }

  if (problems.length > 0) {
    console.error(`check-window-fields: ${problems.length} bare window-less count key(s) in ${files} artefact file(s)`);
    for (const problem of problems) {
      const shown = relative(root, problem.file) || problem.file;
      console.error(`  ${shown}  ${problem.pattern} — ${hintFor(problem.key)}`);
    }
    return 1;
  }

  console.log(`check-window-fields: clean — ${files} artefact file(s), every count key names its window or records why it cannot`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}

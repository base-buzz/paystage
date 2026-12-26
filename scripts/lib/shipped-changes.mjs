/**
 * Shipped-changes query (#1952).
 *
 * The only machine-readable record of what shipped in the last week is git history: CHANGELOG.md is
 * handwritten and tags are sparse. This module turns `git log` into user-visible change rows and joins
 * them to tags and CHANGELOG where those exist.
 *
 * A user-visible change is a commit whose subject carries a conventional user-facing prefix
 * (`feat`, `fix`, `perf`) and whose changed files touch a shipped surface under
 * `apps/`, `packages/`, `integrations/` or `launch/`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const USER_SURFACE_DIRS = ["apps", "packages", "integrations", "launch"];
export const USER_VISIBLE_TYPES = new Set(["feat", "fix", "perf"]);
export const DEFAULT_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

function git(repo, args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Parse `type(scope)!: description`; null when the subject is not conventional. */
export function parseConventionalSubject(subject) {
  const match = /^([a-zA-Z][a-zA-Z0-9-]*)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(subject);
  if (!match) return null;
  return {
    type: match[1].toLowerCase(),
    scope: match[2] ?? null,
    breaking: Boolean(match[3]),
    description: match[4],
  };
}

/** The row id a subject names with `#N` (e.g. `(#1259)` or `fix(#1198):`), else null. */
export function rowIdFromSubject(subject) {
  const match = /(?:^|[^A-Za-z0-9])#(\d{1,6})\b/.exec(subject);
  return match ? Number(match[1]) : null;
}

/** A changed path's shipped surface: `apps/<app>`, `packages/<pkg>`, `integrations/<name>`, or `launch`. */
export function surfaceOfPath(file) {
  for (const dir of USER_SURFACE_DIRS) {
    if (!file.startsWith(`${dir}/`)) continue;
    if (dir === "launch") return "launch";
    const rest = file.slice(dir.length + 1);
    const segment = rest.split("/")[0];
    return segment ? `${dir}/${segment}` : dir;
  }
  return null;
}

export function isUserSurfacePath(file) {
  return surfaceOfPath(file) !== null;
}

/** The primary surface of a commit's changed paths: most changed files, ties broken lexicographically. */
export function surfacesOfPaths(paths) {
  const counts = new Map();
  for (const path of paths) {
    const surface = surfaceOfPath(path);
    if (!surface) continue;
    counts.set(surface, (counts.get(surface) ?? 0) + 1);
  }
  const surfaces = [...counts.keys()].sort();
  if (surfaces.length === 0) return { surface: null, surfaces: [] };
  const primary = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  return { surface: primary, surfaces };
}

/** Tags pointing at a commit, keyed by commit sha (annotated and lightweight tags). */
export function readTagMap(repo) {
  let raw = "";
  try {
    raw = git(repo, ["for-each-ref", "--format=%(objectname)\t%(refname:short)\t%(*objectname)", "refs/tags"]);
  } catch {
    return new Map();
  }
  const map = new Map();
  for (const line of raw.split("\n").filter(Boolean)) {
    const [object, tag, deref] = line.split("\t");
    const target = deref || object;
    if (!target || !tag) continue;
    if (!map.has(target)) map.set(target, []);
    map.get(target).push(tag);
  }
  for (const tags of map.values()) tags.sort();
  return map;
}

/** CHANGELOG `## YYYY-MM-DD` blocks, oldest/newest as written. */
export function parseChangelog(text) {
  const blocks = [];
  let current = null;
  for (const line of String(text ?? "").split("\n")) {
    const heading = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (heading) {
      if (current) blocks.push({ date: current.date, text: current.lines.join("\n").trim() });
      current = { date: heading[1], lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push({ date: current.date, text: current.lines.join("\n").trim() });
  return blocks;
}

function readChangelog(repo) {
  const file = join(repo, "CHANGELOG.md");
  if (!existsSync(file)) return [];
  try {
    return parseChangelog(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function joinChangelog(row, blocks) {
  const byRow = row.row !== null
    ? blocks.find((block) => new RegExp(`(?:^|[^A-Za-z0-9])#${row.row}\\b`).test(block.text))
    : null;
  if (byRow) return { date: byRow.date, text: byRow.text };
  const short = row.sha.slice(0, 7);
  const bySha = blocks.find((block) => block.text.includes(short) || block.text.includes(row.sha));
  if (bySha) return { date: bySha.date, text: bySha.text };
  const byDate = blocks.find((block) => block.date === row.date);
  return byDate ? { date: byDate.date, text: byDate.text } : null;
}

function changedFiles(repo, sha) {
  const raw = git(repo, ["show", "--pretty=format:", "--name-only", "--no-renames", sha]);
  return [...new Set(raw.split("\n").map((line) => line.trim()).filter(Boolean))];
}

/**
 * Return user-visible changes from `repo` in the window `[asOf - days, asOf]`.
 *
 * `asOf` is an ISO timestamp or Date; default is now. Rows are newest first from `git log`.
 */
export function collectShippedChanges({
  repo = process.cwd(),
  days = DEFAULT_DAYS,
  asOf = new Date(),
  since = null,
  until = null,
} = {}) {
  const asOfMs = new Date(asOf).getTime();
  if (!Number.isFinite(asOfMs)) throw new Error(`invalid as-of date: ${asOf}`);
  const untilMs = until ? new Date(until).getTime() : asOfMs;
  if (!Number.isFinite(untilMs)) throw new Error(`invalid until date: ${until}`);
  const sinceMs = since ? new Date(since).getTime() : untilMs - days * DAY_MS;
  if (!Number.isFinite(sinceMs)) throw new Error(`invalid since date: ${since}`);
  if (sinceMs >= untilMs) throw new Error("since must be before until");

  // git --since limits the walk; the exact timestamp filter below makes the boundary deterministic.
  const raw = git(repo, [
    "log",
    "--no-merges",
    `--since=${new Date(sinceMs).toISOString()}`,
    "--format=%H%x1f%ct%x1f%s%x1e",
    "HEAD",
  ]);
  const tagMap = readTagMap(repo);
  const changelog = readChangelog(repo);
  const rows = [];

  for (const record of raw.split("\x1e")) {
    const cleaned = record.replace(/^\r?\n/, "");
    if (!cleaned.trim()) continue;
    const [sha, ctRaw, subjectRaw] = cleaned.split("\x1f");
    const subject = (subjectRaw ?? "").trim();
    const offset = Number(ctRaw);
    if (!sha || !Number.isFinite(offset)) continue;
    const ms = offset * 1000;
    if (ms < sinceMs || ms > untilMs) continue;

    const conventional = parseConventionalSubject(subject);
    if (!conventional || !USER_VISIBLE_TYPES.has(conventional.type)) continue;

    const files = changedFiles(repo, sha);
    const { surface, surfaces } = surfacesOfPaths(files);
    if (!surface) continue;

    const tags = tagMap.get(sha) ?? [];
    const rowId = rowIdFromSubject(subject);
    const row = {
      date: new Date(ms).toISOString().slice(0, 10),
      sha,
      subject,
      type: conventional.type,
      scope: conventional.scope,
      surface,
      surfaces,
      row: rowId,
      // The feature-post arm (ops standings-post --feature --rows) reads row_id/title from a rows
      // fixture; aliasing them here lets its test consume this query's JSON without a translation.
      row_id: rowId,
      title: subject,
      tag: tags[0] ?? null,
      tags,
      changelog: null,
    };
    row.changelog = joinChangelog(row, changelog);
    rows.push(row);
  }

  return rows;
}

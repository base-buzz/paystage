#!/usr/bin/env node
/**
 * The deck's mock manifest is a claim, and a claim that cannot be checked drifts.
 *
 *   node scripts/check-arena-mocks.mjs
 *   PAYSTAGE_BACKLOG=/path/to/backlog.md node scripts/check-arena-mocks.mjs
 *
 * Rules (from docs/plan/pumpfun-deck-clone.md §7):
 *   - every `data-mock="true"` element in the deck source has a `data-mock-id` and is listed in
 *     `apps/console/src/app/arena/MOCKS.md`;
 *   - every id listed in MOCKS.md exists in the deck source (no stale manifest entry);
 *   - every replacement row named by the manifest is still open in the backlog. If the replacement
 *     row is closed, the mock should have been replaced by real data and this check fails.
 *
 * Exit 0 clean · 1 a problem · 2 cannot read the manifest, source or backlog.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DECK_DIR = join(ROOT, "apps/console/src/components/deck");
const APP_DIR = join(ROOT, "apps/console/src/app/arena");
const MANIFEST = join(APP_DIR, "MOCKS.md");

function die(code, message) {
  console.error(`arena-mocks: ${message}`);
  process.exit(code);
}

if (!existsSync(MANIFEST)) die(2, "apps/console/src/app/arena/MOCKS.md is missing");
if (!existsSync(DECK_DIR)) die(2, "apps/console/src/components/deck is missing");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = [...walk(DECK_DIR), ...walk(APP_DIR).filter((file) => /\.(tsx|ts)$/.test(file))];
const source = files.map((file) => ({
  file,
  text: readFileSync(file, "utf8"),
}));

const allText = source.map((entry) => entry.text).join("\n");
const problems = [];

/* 1. Every data-mock usage must be paired with a data-mock-id, and every literal id must be in the manifest. */
const manifestText = readFileSync(MANIFEST, "utf8");
const manifestRows = new Map();
for (const line of manifestText.split("\n")) {
  if (!line.trim().startsWith("|")) continue;
  const cells = line.split("|").map((cell) => cell.trim());
  if (cells.length < 6) continue;
  const idMatch = /^`([a-z0-9][a-z0-9-]*)`$/i.exec(cells[1] ?? "");
  const rowMatch = /#(\d+)/.exec(cells[4] ?? "");
  if (!idMatch || !rowMatch) continue;
  manifestRows.set(idMatch[1], Number(rowMatch[1]));
}
if (manifestRows.size === 0) die(2, "MOCKS.md has no mock rows (expected | `id` | ... | #row |)");

for (const { file, text } of source) {
  if (!text.includes("data-mock")) continue;
  const tags = text.match(/<[^>]*data-mock[^>]*>/gs) ?? [];
  for (const tag of tags) {
    if (!/data-mock-id/.test(tag)) {
      problems.push(`${file.replace(`${ROOT}/`, "")}: a data-mock tag has no data-mock-id`);
      continue;
    }
    const literal = /data-mock-id="([^"]+)"/.exec(tag)?.[1];
    if (literal && !manifestRows.has(literal)) {
      problems.push(`${file.replace(`${ROOT}/`, "")}: data-mock-id "${literal}" is not listed in MOCKS.md`);
    }
  }
  // Literal ids supplied through a prop (the shared DeckColumn mockId path) are still checked here.
  for (const match of text.matchAll(/\bmockId="([^"]+)"/g)) {
    if (!manifestRows.has(match[1])) {
      problems.push(`${file.replace(`${ROOT}/`, "")}: mockId "${match[1]}" is not listed in MOCKS.md`);
    }
  }
}

/* 2. Every manifest id must exist in the deck source. */
for (const id of manifestRows.keys()) {
  if (!allText.includes(`"${id}"`)) {
    problems.push(`MOCKS.md lists "${id}" but the deck source does not contain it`);
  }
}

/* 3. Every replacement row in the manifest must still be open. */
const backlogCandidates = [
  process.env.PAYSTAGE_BACKLOG,
  "/work/ops/docs/backlog.md",
  join(ROOT, "docs/backlog.md"),
  join(ROOT, "docs/state/backlog.md"),
].filter(Boolean);
const backlogPath = backlogCandidates.find((candidate) => existsSync(candidate));
if (!backlogPath) {
  die(2, "no backlog file found (set PAYSTAGE_BACKLOG to test the closed-row rule)");
}
const backlog = readFileSync(backlogPath, "utf8");

/** Parse numbered rows and whether each one is closed (struck through or under a Done section). */
function backlogStatuses(text) {
  const rows = new Map();
  let section = "";
  for (const line of text.split("\n")) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      section = heading[1].toLowerCase();
      continue;
    }
    const row = /^(\d+)\.\s+(.*)$/.exec(line);
    if (!row) continue;
    const id = Number(row[1]);
    const title = row[2].trim();
    const struck = title.startsWith("~~") || /\s~~$/.test(title);
    const doneSection = /\bdone\b/.test(section);
    rows.set(id, { title, closed: struck || doneSection });
  }
  return rows;
}

const statuses = backlogStatuses(backlog);
for (const [id, replacement] of manifestRows) {
  const status = statuses.get(replacement);
  if (!status) {
    problems.push(`mock "${id}" names replacement row #${replacement}, which is not in ${backlogPath}`);
  } else if (status.closed) {
    problems.push(
      `mock "${id}" names replacement row #${replacement}, which is closed — wire the real data and remove the mock`,
    );
  }
}

if (problems.length > 0) {
  console.error("arena-mocks: FAIL");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `arena-mocks: ok (${manifestRows.size} mock id(s), replacement row(s) ${[...manifestRows.values()].map((n) => `#${n}`).join(", ")} open in ${backlogPath})`,
);

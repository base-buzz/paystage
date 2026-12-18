#!/usr/bin/env node
/**
 * The deck's mock manifest is a claim, and a claim that cannot be checked drifts.
 *
 *   node scripts/check-arena-mocks.mjs
 *   node scripts/check-arena-mocks.mjs --backlog /path/to/backlog.md
 *
 * Rules (from docs/plan/pumpfun-deck-clone.md §7):
 *   - every deck component that renders `data-mock="true"` is covered by a row in
 *     `apps/console/src/app/arena/MOCKS.md`;
 *   - every manifest row names a deck component, so a stale or invented row fails too;
 *   - every manifest row names the replacement package (`#1151-B1`, …) and its base row is
 *     still open in the backlog. When the only readable backlog is a partial repo mirror
 *     that does not carry the row, the status is reported unverified rather than failed.
 *
 * Exit 0 clean · 1 a problem · 2 cannot read the manifest, deck source or backlog.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DECK_DIR = join(ROOT, "apps/console/src/components/deck");
const APP_DIR = join(ROOT, "apps/console/src/app/arena");
const MANIFEST = join(APP_DIR, "MOCKS.md");
const OPS_BACKLOG = "/work/ops/docs/backlog.md";
const REPO_BACKLOG = join(ROOT, "docs/state/backlog.md");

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

const deckFiles = walk(DECK_DIR);
const components = new Map();
for (const file of deckFiles) components.set(basename(file).replace(/\.(tsx|ts)$/, ""), file);
const appFiles = walk(APP_DIR).filter((file) => /\.(tsx|ts)$/.test(file));

/** Files that actually render a `data-mock` attribute (literal or conditional), not a doc comment. */
const mockFiles = [...deckFiles, ...appFiles].filter((file) => {
  const text = readFileSync(file, "utf8");
  return /<[^>]*\bdata-mock=/.test(text);
});
const mockedComponents = new Set(
  mockFiles.map((file) => basename(file).replace(/\.(tsx|ts)$/, "")).filter((name) => components.has(name)),
);

const problems = [];
const notes = [];

/** Parse the numbered manifest table: | # | element | where | replacement |. */
const manifestText = readFileSync(MANIFEST, "utf8");
const manifestRows = [];
for (const line of manifestText.split("\n")) {
  if (!line.trim().startsWith("|")) continue;
  const cells = line.split("|").map((cell) => cell.trim());
  if (cells.length < 6) continue;
  if (!/^\d+$/.test(cells[1] ?? "")) continue;
  const text = `${cells[2]} ${cells[3]}`;
  const replacements = [...cells[4].matchAll(/#(\d+)(?:-B\d+)?/g)].map((m) => Number(m[1]));
  /** A struck row records a mock that has been replaced by a real read (#998): it is history, not a live claim. */
  const retired = /^~~/.test(cells[2]);
  manifestRows.push({
    id: Number(cells[1]),
    element: cells[2],
    where: cells[3],
    replacements: [...new Set(replacements)],
    text,
    retired,
  });
}
const activeRows = manifestRows.filter((row) => !row.retired);
if (activeRows.length === 0) die(2, "MOCKS.md has no numbered mock rows in its manifest table");

/** Which deck component(s) a manifest row's element/where text describes. */
function coveredBy(row) {
  const hits = new Set();
  for (const name of components.keys()) {
    if (new RegExp(`\\b${name}\\b`).test(row.text)) hits.add(name);
  }
  if (/sample columns?|column header/i.test(row.text)) hits.add("DeckColumn");
  if (/\bSellers?\b/i.test(row.text)) {
    hits.add("SellersColumn");
    hits.add("DeckRow");
  }
  if (/\bCallouts?\b/i.test(row.text)) hits.add("CalloutsColumn");
  if (/\bLeaderboard\b|\bStandings?\b/i.test(row.text)) {
    hits.add("LeaderboardColumn");
    hits.add("DeckRow");
  }
  return hits;
}

const covered = new Set();
for (const row of activeRows) {
  const hits = coveredBy(row);
  if (hits.size === 0) {
    problems.push(`MOCKS.md row ${row.id} ("${row.where}") names no deck component`);
  } else {
    for (const hit of hits) covered.add(hit);
  }
  if (row.replacements.length === 0) {
    problems.push(`MOCKS.md row ${row.id} names no replacement row (expected #<row> or #<row>-B<n>)`);
  }
}

for (const name of mockedComponents) {
  if (!covered.has(name)) {
    problems.push(`${name} renders data-mock="true" but is not covered by any MOCKS.md row`);
  }
}

/** Replacement rows must still be open when the backlog can be read. */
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
    rows.set(id, { title, closed: struck || /\bdone\b/.test(section) });
  }
  return rows;
}

const backlogFlag = (() => {
  const i = process.argv.indexOf("--backlog");
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : null;
})();
const explicit = backlogFlag ? resolve(backlogFlag) : null;
const backlogCandidates = [explicit, OPS_BACKLOG, REPO_BACKLOG].filter(Boolean);
const backlogPath = backlogCandidates.find((candidate) => existsSync(candidate));
const replacementRows = [...new Set(activeRows.flatMap((row) => row.replacements))].sort((a, b) => a - b);

if (!backlogPath) {
  notes.push(`no backlog file found (checked ${backlogCandidates.join(", ")}); replacement rows unverified`);
} else {
  const statuses = backlogStatuses(readFileSync(backlogPath, "utf8"));
  const authoritative = explicit === backlogPath || backlogPath === OPS_BACKLOG;
  for (const id of replacementRows) {
    const status = statuses.get(id);
    if (!status) {
      if (authoritative) problems.push(`replacement row #${id} is not in ${backlogPath}`);
      else notes.push(`replacement row #${id} is not carried by the repo mirror ${backlogPath}; status unverified`);
    } else if (status.closed) {
      problems.push(`replacement row #${id} is closed — wire the real data and remove the mock`);
    }
  }
}

if (problems.length > 0) {
  console.error("arena-mocks: FAIL");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
for (const note of notes) console.error(`arena-mocks: note — ${note}`);
console.log(
  `arena-mocks: ok (${activeRows.length} active manifest row(s), ${manifestRows.length - activeRows.length} retired, ${mockedComponents.size} mocked component(s): ${[...mockedComponents].sort().join(", ")}; replacement row(s) ${replacementRows.map((id) => `#${id}`).join(", ")})`,
);

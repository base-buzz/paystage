#!/usr/bin/env node
/**
 * Close a backlog row from the commit that shipped it, so closing is a consequence of merging rather than a separate edit.
 *
 *   node bin/close-shipped.mjs --since "6 hours ago"          # report what would close
 *   node bin/close-shipped.mjs --since "6 hours ago" --write   # strike the rows in /work/ops/docs/backlog.md
 *
 * **The repo's history already ends subjects with `(#NNN)`.** So the link between a ship and a row exists; what did not exist was anything that read it.
 * Forty-four rows were recorded as shipped more than once on 2026-12-05 because closing was a hand edit that happened after a push, sometimes not at all.
 *
 * **It refuses to close on the subject alone.** A commit that names a row must also carry evidence in its body — a `Verified:` line, a test name, or a URL —
 * because `(#661)` in a message is a claim like any other. **A strike is an assertion that someone checked, and this script exists to keep that true.**
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const sinceIdx = process.argv.indexOf("--since");
const SINCE = sinceIdx > 0 ? process.argv[sinceIdx + 1] : "6 hours ago";
const WRITE = process.argv.includes("--write");
const OPS = "/work/ops";
const BACKLOG = `${OPS}/docs/backlog.md`;

const raw = execFileSync("git", ["-C", "/work/paystage", "log", `--since=${SINCE}`, "--format=%H%x1f%s%x1f%b%x1e"], { encoding: "utf8" });
const commits = raw.split("\x1e").filter((c) => c.trim()).map((c) => {
  const [sha, subject, body] = c.split("\x1f");
  return { sha, subject: subject?.trim() ?? "", body: body ?? "" };
});

const named = [];
for (const commit of commits) {
  for (const match of commit.subject.matchAll(/\(#(\d{1,4})\)/g)) {
    const id = match[1];
    const evidence = /(^|\n)\s*(Verified|verifies|evidence):/i.test(commit.body) || /https?:\/\//.test(commit.body) || /(^|\n)\s*Test:/i.test(commit.body);
    named.push({ id, sha: commit.sha.slice(0, 7), subject: commit.subject.slice(0, 70), evidence });
  }
}

const text = readFileSync(BACKLOG, "utf8");
const lines = text.split("\n");
const closable = [];
const unevidenced = [];

for (const entry of named) {
  const idx = lines.findIndex((l) => l.startsWith(`${entry.id}. `));
  if (idx === -1) continue;                       // already struck, or no such row
  if (!entry.evidence) { unevidenced.push(entry); continue; }
  closable.push({ ...entry, idx });
}

for (const e of unevidenced) console.error(`close-shipped: #${e.id} named by ${e.sha} with no evidence line in the body — not closed (${e.subject})`);
for (const e of closable) console.log(`close-shipped: would close #${e.id} from ${e.sha} (${e.subject})`);

if (WRITE && closable.length) {
  for (const e of closable) {
    const line = lines[e.idx];
    const title = line.slice(`${e.id}. `.length);
    lines[e.idx] = `${e.id}. ~~${title}~~`;
    lines.splice(e.idx + 1, 0, `    - **closed from the commit that shipped it (${e.sha}):** \`bin/close-shipped.mjs\` read the row id from the subject and the evidence from the body, so this strike is a consequence of the merge rather than a separate edit.`);
  }
  writeFileSync(BACKLOG, lines.join("\n"));
  console.log(`close-shipped: struck ${closable.length} row(s) in docs/backlog.md`);
  process.exit(0);
}

if (unevidenced.length) process.exit(1);
console.log(`close-shipped: ${closable.length} row(s) closable from ${named.length} named commit(s) since ${SINCE}${WRITE ? "" : " (dry run — pass --write)"}`);

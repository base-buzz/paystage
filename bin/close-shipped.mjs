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
 *
 * **It also refuses to close without a PIR (#936).** The commit body is the *author's* evidence; the PIR is the
 * reviewer's re-read of the row's done-when, the evidence linked, and a pass/fail verdict. A `fail` verdict is the
 * row going back to the queue with its remedial stated, not a strike; a missing or unreadable PIR is not a close.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { normalise, parsePirFromBlock, extractDoneWhen, validatePir } from "../scripts/lib/pir.mjs";

const flag = (name, dflt = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : dflt;
};

const SINCE = flag("since", "6 hours ago");
const WRITE = process.argv.includes("--write");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = flag("repo", "/work/paystage");
const OPS = "/work/ops";
const BACKLOG = flag("backlog", `${OPS}/docs/backlog.md`);

const raw = execFileSync("git", ["-C", REPO, "log", `--since=${SINCE}`, "--format=%H%x1f%s%x1f%b%x1e"], { encoding: "utf8" });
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
const unreviewed = [];
const failedReview = [];
const alreadyStruck = [];

/** The row's block: its own line up to the next numbered row. */
function blockAt(index) {
  let end = lines.length;
  for (let i = index + 1; i < lines.length; i++) {
    if (/^\d{1,4}\.\s/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(index, end);
}

for (const entry of named) {
  const idx = lines.findIndex((l) => l.startsWith(`${entry.id}. `));
  if (idx === -1) continue;                       // no such row in the backlog
  /**
   * **An already-struck row is a no-op, not a second strike.** The row line keeps its `NNN. ` prefix when it is
   * struck (`NNN. ~~title~~`), so a plain `startsWith` finds it again on the next pass — the first version
   * re-wrapped the title to `~~~~title~~~~` and appended a second note (proven by `close-shipped.test.mjs`) for any
   * commit still inside `--since`. A close is idempotent: the second run must leave the file byte for byte.
   */
  if (/^\d{1,4}\.\s*~~/.test(lines[idx])) {
    alreadyStruck.push(entry);
    continue;
  }
  if (!entry.evidence) { unevidenced.push(entry); continue; }

  /**
   * **The PIR is read before the row is struck, and the row's own done-when is what it is checked against.**
   * A reviewer who reviewed a different condition has not reviewed this row; a fail verdict is a remedial, not
   * a closure.
   */
  const block = blockAt(idx).join("\n");
  const parsed = parsePirFromBlock(block);
  if (!parsed.found) {
    unreviewed.push({ ...entry, why: "no PIR record in the row block" });
    continue;
  }
  if (parsed.error) {
    unreviewed.push({ ...entry, why: parsed.error });
    continue;
  }
  const problems = validatePir(parsed.pir, {
    doneWhen: extractDoneWhen(block),
    baseDirs: [ROOT, REPO, OPS],
    rowIds: new Set(lines.map((l) => /^(\d{1,4})\.\s/.exec(l)?.[1]).filter(Boolean).map(Number)),
  });
  if (problems.length) {
    unreviewed.push({ ...entry, why: problems.join("; ") });
    continue;
  }
  if (parsed.pir.verdict === "fail") {
    failedReview.push({ ...entry, remedial: normalise(parsed.pir.remedial) });
    continue;
  }
  closable.push({ ...entry, idx, pir: parsed.pir });
}

for (const e of alreadyStruck) console.log(`close-shipped: #${e.id} is already struck by ${e.sha} — nothing to do`);
for (const e of unevidenced) console.error(`close-shipped: #${e.id} named by ${e.sha} with no evidence line in the body — not closed (${e.subject})`);
for (const e of unreviewed) console.error(`close-shipped: #${e.id} has no usable PIR — not closed (${e.why})`);
for (const e of failedReview) console.error(`close-shipped: #${e.id} PIR verdict is FAIL — returning it to the queue with the remedial: ${e.remedial}`);
for (const e of closable) console.log(`close-shipped: would close #${e.id} from ${e.sha} (PIR ${e.pir.reviewed_at.slice(0, 10)} by ${e.pir.reviewer}; ${e.subject})`);

if (WRITE && closable.length) {
  // Splice from the bottom so earlier indexes stay valid.
  for (const e of [...closable].sort((a, b) => b.idx - a.idx)) {
    lines[e.idx] = `${e.id}. ~~${lines[e.idx].slice(`${e.id}. `.length)}~~`;
    lines.splice(e.idx + 1, 0,
      `    - **closed from the commit that shipped it (${e.sha}):** \`bin/close-shipped.mjs\` read the row id from the subject and the evidence from the body, and required the PIR pass below, so this strike is a consequence of the merge rather than a separate edit.`);
  }
  writeFileSync(BACKLOG, lines.join("\n"));
  console.log(`close-shipped: struck ${closable.length} row(s) in ${BACKLOG}`);
}

const blocked = unevidenced.length + unreviewed.length + failedReview.length;
if (blocked) {
  console.error(`close-shipped: ${blocked} row(s) NOT closed — ${unevidenced.length} without commit evidence, ${unreviewed.length} without a usable PIR, ${failedReview.length} with a fail verdict`);
  process.exit(1);
}
console.log(`close-shipped: ${closable.length} row(s) closable from ${named.length} named commit(s) since ${SINCE}${WRITE ? "" : " (dry run — pass --write)"}`);

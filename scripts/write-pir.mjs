#!/usr/bin/env node
/**
 * Write the PIR that a close requires (#936).
 *
 *   node scripts/write-pir.mjs --row 936 --verdict pass \\
 *     --evidence "scripts/lib/pir.mjs,https://example.com/run/123" \\
 *     --reviewed-by "session-…" [--write]
 *
 * The review is written into the row's own markdown block, because the page reads `backlog_rows.raw` and a PIR
 * outside that block is a PIR the page cannot read. The done-when is copied from the row, not accepted from the
 * caller: that is what makes the check a *re-read* rather than a second assertion.
 *
 * Default is a dry run that prints the line. `--write` replaces an existing PIR or appends one to the block.
 * A `fail` verdict must carry `--remedial`, and it is the signal to leave the row in the queue. It never strikes
 * a row; `bin/close-shipped.mjs` is the closure path and it refuses to strike without a valid pass.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { normalise, splitBacklogRows, validatePir } from "./lib/pir.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const list = (name) => (flag(name) ?? "").split(",").map((value) => value.trim()).filter(Boolean);

function usage(message) {
  console.error(`write-pir: ${message}`);
  console.error("usage: node scripts/write-pir.mjs --row N --verdict pass|fail --evidence <a,b,c> --reviewed-by <session> [--remedial <line>] [--backlog <path>] [--write]");
  process.exit(2);
}

const row = Number(flag("row"));
if (!Number.isInteger(row) || row < 1) usage("--row must be a backlog row number");
const verdict = flag("verdict");
if (verdict !== "pass" && verdict !== "fail") usage('--verdict must be "pass" or "fail"');
const evidence = list("evidence");
if (evidence.length === 0) usage("--evidence needs at least one path, URL, sha or #row reference");
const reviewedBy = (flag("reviewed-by") ?? "").trim();
if (reviewedBy.length < 3) usage("--reviewed-by must name the session or person that reviewed the row");
const remedial = (flag("remedial") ?? "").trim();
if (verdict === "fail" && remedial.length === 0) usage("a fail verdict needs --remedial: what goes back to the queue");

const backlogPath = resolve(flag("backlog") ?? "/work/ops/docs/backlog.md");
let text;
try {
  text = readFileSync(backlogPath, "utf8");
} catch (error) {
  console.error(`write-pir: cannot read ${backlogPath} — ${error.message}`);
  process.exit(2);
}

const rows = splitBacklogRows(text);
const rowIds = new Set(rows.map((entry) => entry.id));
const target = rows.find((entry) => entry.id === row);
if (!target) {
  console.error(`write-pir: #${row} is not in ${backlogPath}`);
  process.exit(1);
}
if (target.struck) {
  console.error(`write-pir: #${row} is already struck; a PIR written now would be a review of a closed row, not a condition of its close`);
  process.exit(1);
}
if (!target.doneWhen) {
  console.error(`write-pir: #${row} has no "done when:" line to re-read, so a PIR cannot prove one`);
  process.exit(1);
}

const pir = {
  done_when: normalise(target.doneWhen),
  evidence,
  verdict,
  reviewed_at: flag("reviewed-at") ?? new Date().toISOString(),
  reviewer: reviewedBy,
  ...(verdict === "fail" ? { remedial } : {}),
};

const problems = validatePir(pir, {
  doneWhen: target.doneWhen,
  baseDirs: [ROOT, "/work/paystage", "/work/ops"], // hardcoded-path-ok — deliberate operator-tree search roots
  rowIds,
});
if (problems.length) {
  console.error(`write-pir: refusing to write #${row} — ${problems.join("; ")}`);
  process.exit(1);
}

const line = `    - PIR: ${JSON.stringify(pir)}`;
if (!argv.includes("--write")) {
  console.log(line);
  console.log(`write-pir: dry run for #${row} (${verdict}) — pass --write to put it in ${backlogPath}`);
  process.exit(0);
}

const lines = text.split("\n");
const blockLines = lines.slice(target.start, target.end);
const existing = blockLines.findIndex((entry) => /^\s*[-*]\s*PIR:/i.test(entry));
if (existing > -1) {
  blockLines[existing] = line;
} else {
  // Insert after the last non-blank line of the block, before the blank separator / next row.
  let at = blockLines.length;
  while (at > 1 && blockLines[at - 1].trim() === "") at--;
  blockLines.splice(at, 0, line);
}
lines.splice(target.start, target.end - target.start, ...blockLines);
writeFileSync(backlogPath, lines.join("\n"));

console.log(`write-pir: wrote #${row} (${verdict}) into ${backlogPath}`);
console.log(
  verdict === "pass"
    ? "write-pir: the PIR is complete; close with bin/close-shipped.mjs (it re-reads the row and refuses a strike without this pass)"
    : `write-pir: the verdict is fail, so do not close — the row stays in the queue with the remedial stated: ${remedial}`,
);

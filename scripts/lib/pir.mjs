/**
 * A PIR (post-implementation review) on a backlog row (#936).
 *
 * The review is part of the row's own markdown block, not a separate store and not a sentence in a commit
 * message. That choice is the row's own constraint: the backlog page reads `backlog_rows`, the queue mirrors
 * `docs/backlog.md` into that table, and a PIR that the page cannot read is the same as no PIR. Putting the
 * record in the block means there is one source of truth (the file) and one read path (the page's `raw`).
 *
 * The line is:
 *
 *     - PIR: {"done_when":"…","evidence":["…"],"verdict":"pass","reviewed_at":"2026-12-14T08:00:00Z","reviewer":"session-…"}
 *
 * `done_when` is the condition re-read, quoted exactly (whitespace-normalised). `evidence` is at least one
 * path, URL, commit sha or `#row` reference a reader can follow. `verdict` is `pass` or `fail`; a `fail`
 * carries a `remedial` and is the signal to return the row to the queue rather than strike it.
 *
 * A reviewer who has to type this by hand will get the JSON wrong, so `scripts/write-pir.mjs` writes it and
 * `bin/close-shipped.mjs` refuses to strike a row without a valid pass. The page renders the same record.
 */

import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

/** The one marker. Case-insensitive so a hand-written `- Pir:` is read rather than silently ignored. */
const PIR_LINE = /^\s*[-*]\s*PIR:\s*(\{.*\})\s*$/i;
const ROW_START = /^(\d{1,4})\.\s+(.*)$/;
const DONE_WHEN = /^\s*[-*]\s*done when\b[^:]*:\s*(.*)$/i;
const BLOCK_END = /^\s*(?:[-*·]\s|\d{1,4}\.\s)/;

/** Collapse whitespace so a wrapped markdown line and a single-line quote compare equal. */
export function normalise(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The row's done-when, including continuation lines.
 *
 * Rows in the store wrap the condition across lines; the first line alone would make the PIR's re-read fail
 * on a row that is actually correct. Collection stops at the next bullet, the next row, or a blank line.
 */
export function extractDoneWhen(blockText) {
  const lines = String(blockText ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = DONE_WHEN.exec(lines[i]);
    if (!match) continue;
    const parts = [match[1]];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === "") break;
      if (BLOCK_END.test(lines[j])) break;
      parts.push(lines[j].trim());
    }
    return normalise(parts.join(" "));
  }
  return null;
}

/** Read the PIR record out of one row block. Exactly one is allowed; a duplicate is a finding, not a merge. */
export function parsePirFromBlock(blockText) {
  const lines = String(blockText ?? "").split("\n");
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const match = PIR_LINE.exec(lines[i]);
    if (match) found.push({ line: i + 1, json: match[1] });
  }
  if (found.length === 0) return { pir: null, error: null, line: null, found: false };
  if (found.length > 1) {
    return { pir: null, error: `duplicate PIR records at lines ${found.map((f) => f.line).join(", ")}`, line: found[0].line, found: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(found[0].json);
  } catch (error) {
    return { pir: null, error: `PIR is not valid JSON: ${String(error.message).slice(0, 120)}`, line: found[0].line, found: true };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { pir: null, error: "PIR must be a JSON object", line: found[0].line, found: true };
  }
  return { pir: parsed, error: null, line: found[0].line, found: true };
}

/** A row reference (`#123`) or a commit sha is evidence a reader can follow without a path on this machine. */
const SHA = /^[0-9a-f]{7,40}$/i;
const ROW_REF = /^#(\d{1,4})$/;

/**
 * Validate one PIR against its row. Pure apart from the optional path resolver, so the page, the check and
 * the closure path can share the same rules.
 *
 * `baseDirs` is where a repository-relative evidence path may live. The page passes none (it cannot see the
 * ops tree); the check passes `/work/paystage` and `/work/ops`; the closure path passes the repo root.
 */
export function validatePir(pir, { doneWhen = null, baseDirs = [], rowIds = null } = {}) {
  const problems = [];
  if (!pir || typeof pir !== "object" || Array.isArray(pir)) return ["PIR is not an object"];

  const verdict = pir.verdict;
  if (verdict !== "pass" && verdict !== "fail") problems.push(`verdict must be "pass" or "fail", got ${JSON.stringify(verdict)}`);

  if (typeof pir.done_when !== "string" || normalise(pir.done_when) === "") {
    problems.push("done_when must quote the condition that was re-read");
  } else if (!doneWhen) {
    problems.push("the row has no done-when to re-read");
  } else if (normalise(pir.done_when) !== normalise(doneWhen)) {
    problems.push("done_when does not match the row's current done-when (re-read it and copy it exactly)");
  }

  if (!Array.isArray(pir.evidence) || pir.evidence.length === 0) {
    problems.push("evidence must be a non-empty array of paths, URLs, shas or #row references");
  } else {
    for (const [index, item] of pir.evidence.entries()) {
      const what = `evidence[${index}]`;
      if (typeof item !== "string" || item.trim() === "") {
        problems.push(`${what} must be a non-empty string`);
        continue;
      }
      const value = item.trim();
      if (/^https?:\/\//i.test(value)) {
        try {
          const url = new URL(value);
          if (!url.hostname) problems.push(`${what} has a URL with no host`);
        } catch {
          problems.push(`${what} is not a valid URL`);
        }
        continue;
      }
      if (SHA.test(value)) continue;
      const rowRef = ROW_REF.exec(value);
      if (rowRef) {
        if (rowIds && !rowIds.has(Number(rowRef[1]))) problems.push(`${what} points at #${rowRef[1]}, which is not in the backlog`);
        continue;
      }
      // A path. Absolute paths are checked as given; relative ones against every base directory.
      const candidates = isAbsolute(value) ? [value] : baseDirs.map((dir) => resolve(dir, value));
      if (candidates.length === 0) continue; // the page has no repository roots; syntax is all it can judge
      const resolved = candidates.some((candidate) => {
        try {
          return existsSync(candidate) && statSync(candidate).isFile();
        } catch {
          return false;
        }
      });
      if (!resolved) problems.push(`${what} "${value}" does not resolve to a file in ${baseDirs.join(" or ") || "the repository"}`);
    }
  }

  if (typeof pir.reviewed_at !== "string" || !Number.isFinite(Date.parse(pir.reviewed_at))) {
    problems.push("reviewed_at must be an ISO timestamp");
  }
  if (typeof pir.reviewer !== "string" || pir.reviewer.trim().length < 3) {
    problems.push("reviewer must name the session or person that reviewed the row");
  }
  if (verdict === "fail" && (typeof pir.remedial !== "string" || pir.remedial.trim() === "")) {
    problems.push("a fail verdict must state the remedial — what goes back to the queue");
  }

  return problems;
}

/** Split a backlog file into rows. The same shape `bin/check-closures.mjs` uses, so the two checks agree on what a row is. */
export function splitBacklogRows(text) {
  const rows = [];
  let current = null;
  const all = String(text ?? "").split("\n");
  for (let i = 0; i < all.length; i++) {
    const match = ROW_START.exec(all[i]);
    if (match) {
      if (current) rows.push(current);
      current = {
        id: Number(match[1]),
        head: match[2],
        struck: /^~~/.test(match[2]),
        start: i,
        lines: [all[i]],
      };
    } else if (current) {
      current.lines.push(all[i]);
    }
  }
  if (current) rows.push(current);
  return rows.map((row) => {
    const body = row.lines.join("\n");
    const { pir, error, line } = parsePirFromBlock(body);
    return {
      id: row.id,
      title: row.head.replace(/^~~|~~$/g, "").trim(),
      struck: row.struck,
      start: row.start,
      end: row.start + row.lines.length,
      body,
      doneWhen: extractDoneWhen(body),
      pir,
      pirError: error,
      /** 1-based line inside `body`; add `start` for the file line. */
      pirLine: line,
    };
  });
}

/**
 * Audit a set of rows against the PIR rule.
 *
 * `baseline` is the set of ids closed before the rule landed. They are grandfathered for a **missing** PIR
 * only: a PIR that exists and is invalid, or a fail verdict on a closed row, is a finding whatever the id.
 * That is the same ratchet `check-closures.mjs` uses, and for the same reason — a check that is red on 600
 * historical rows is a check people learn to ignore.
 */
export function auditRows(rows, { baseline = new Set(), baseDirs = [], rowIds = null } = {}) {
  const findings = [];
  let closed = 0;
  let withPir = 0;
  let grandfathered = 0;
  for (const row of rows) {
    if (!row.struck) continue;
    closed++;
    if (!row.pir) {
      if (row.pirError) findings.push({ id: row.id, kind: "invalid", detail: row.pirError });
      else if (baseline.has(String(row.id))) grandfathered++;
      else findings.push({ id: row.id, kind: "missing", detail: "closed with no PIR record" });
      continue;
    }
    withPir++;
    const problems = validatePir(row.pir, { doneWhen: row.doneWhen, baseDirs, rowIds });
    if (problems.length) findings.push({ id: row.id, kind: "invalid", detail: problems.join("; ") });
    else if (row.pir.verdict === "fail") {
      findings.push({ id: row.id, kind: "failed", detail: `closed with a fail verdict — remedial: ${normalise(row.pir.remedial)}` });
    }
  }
  return { closed, withPir, grandfathered, findings };
}

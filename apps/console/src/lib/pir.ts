/**
 * A PIR (post-implementation review) on a backlog row (#936), on the reading side.
 *
 * The canonical rules live in `scripts/lib/pir.mjs`, because the closure path and the check are plain Node and
 * the page is the third reader. This module is the same parser in TypeScript: it must not drift, so
 * `apps/console/tests/pir.test.ts` requires the `.mjs` parser and compares both against one fixture set.
 *
 * The page cannot resolve an evidence path (it runs without the ops tree), so this side checks syntax and the
 * done-when match; the check and `bin/close-shipped.mjs` are what prove a path exists. That split is deliberate:
 * the page must be able to say "no PIR" or "PIR invalid" for a row the checker would also refuse, without
 * pretending it can read the filesystem from a Worker.
 */

export type PirVerdict = "pass" | "fail";

export interface PirRecord {
  done_when: string;
  evidence: string[];
  verdict: PirVerdict;
  reviewed_at: string;
  reviewer: string;
  /** Required when `verdict` is `fail`: what goes back to the queue. */
  remedial?: string;
  [key: string]: unknown;
}

export interface PirParse {
  pir: PirRecord | null;
  error: string | null;
  line: number | null;
  found: boolean;
}

const PIR_LINE = /^\s*[-*]\s*PIR:\s*(\{.*\})\s*$/i;
const ROW_START = /^(\d{1,4})\.\s+(.*)$/;
const DONE_WHEN = /^\s*[-*]\s*done when\b[^:]*:\s*(.*)$/i;
const BLOCK_END = /^\s*(?:[-*·]\s|\d{1,4}\.\s)/;
const SHA = /^[0-9a-f]{7,40}$/i;
const ROW_REF = /^#(\d{1,4})$/;

/** Collapse whitespace so a wrapped markdown line and a single-line quote compare equal. */
export function normalise(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** The row's done-when, including continuation lines. */
export function extractDoneWhen(blockText: string | null | undefined): string | null {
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
export function parsePirFromBlock(blockText: string | null | undefined): PirParse {
  const lines = String(blockText ?? "").split("\n");
  const found: Array<{ line: number; json: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const match = PIR_LINE.exec(lines[i]);
    if (match) found.push({ line: i + 1, json: match[1] });
  }
  if (found.length === 0) return { pir: null, error: null, line: null, found: false };
  if (found.length > 1) {
    return {
      pir: null,
      error: `duplicate PIR records at lines ${found.map((f) => f.line).join(", ")}`,
      line: found[0].line,
      found: true,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(found[0].json);
  } catch (error) {
    return {
      pir: null,
      error: `PIR is not valid JSON: ${String(error instanceof Error ? error.message : error).slice(0, 120)}`,
      line: found[0].line,
      found: true,
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { pir: null, error: "PIR must be a JSON object", line: found[0].line, found: true };
  }
  return { pir: parsed as PirRecord, error: null, line: found[0].line, found: true };
}

/**
 * The syntax and done-when rules. Path existence is not judged here: the Worker cannot see the repository, so
 * it would be a check that always passes or always fails for the wrong reason. `scripts/lib/pir.mjs` adds the
 * resolver.
 */
export function validatePir(
  pir: PirRecord | null,
  { doneWhen = null, rowIds = null }: { doneWhen?: string | null; rowIds?: Set<number> | null } = {},
): string[] {
  const problems: string[] = [];
  if (!pir || typeof pir !== "object" || Array.isArray(pir)) return ["PIR is not an object"];

  const verdict = pir.verdict;
  if (verdict !== "pass" && verdict !== "fail") {
    problems.push(`verdict must be "pass" or "fail", got ${JSON.stringify(verdict)}`);
  }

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
      // A path is syntax-checked only here; the check and the closer prove it resolves.
      if (value.includes("\n")) problems.push(`${what} must be one path, URL, sha or #row reference`);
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

export interface PirRowBlock {
  id: number;
  title: string;
  struck: boolean;
  body: string;
  doneWhen: string | null;
  pir: PirRecord | null;
  pirError: string | null;
}

/** The row blocks in a backlog file, for the conformance test and any server-side reader. */
export function splitBacklogRows(text: string | null | undefined): PirRowBlock[] {
  const rows: PirRowBlock[] = [];
  let current: { id: number; head: string; lines: string[] } | null = null;
  const push = (row: { id: number; head: string; lines: string[] }) => {
    const body = row.lines.join("\n");
    const parsed = parsePirFromBlock(body);
    rows.push({
      id: row.id,
      title: row.head.replace(/^~~|~~$/g, "").trim(),
      struck: /^~~/.test(row.head),
      body,
      doneWhen: extractDoneWhen(body),
      pir: parsed.pir,
      pirError: parsed.error,
    });
  };
  for (const line of String(text ?? "").split("\n")) {
    const match = ROW_START.exec(line);
    if (match) {
      if (current) push(current);
      current = { id: Number(match[1]), head: match[2], lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) push(current);
  return rows;
}

/**
 * The page's one-line state for a closed row. `missing` and `invalid` are both visible: a PIR the page cannot
 * read is no PIR, which is the row's own words.
 */
export type PirState = "pass" | "fail" | "invalid" | "missing" | null;

export function pirState(row: { done: boolean; pir: PirRecord | null; pirError: string | null }): PirState {
  if (!row.done) return null;
  if (row.pirError) return "invalid";
  if (!row.pir) return "missing";
  return row.pir.verdict === "fail" ? "fail" : "pass";
}

import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The manifest: seeds are questions, not topics (`docs/plan/manifest-loop.md`).
 *
 * This module holds the contract the three `/api/seeds` verbs share — the lever/status vocabularies, the
 * validators, and the key check. It owns no transport: the route decides status codes, this file decides
 * what a valid seed is, so a test can pin the rules without standing up Next.
 */

export const LEVERS = ["D", "R", "T", "P"] as const;
export type Lever = (typeof LEVERS)[number];

export const STATUSES = ["open", "promoted", "rejected", "answered"] as const;
export type SeedStatus = (typeof STATUSES)[number];

/** The columns the manifest page and the GET endpoint publish. */
export const SEED_SELECT =
  "select=id,lever,question,settled_by,feeds,status,promoted_to,produced_rows,rejected_reason,source,created_at,updated_at";

export interface Seed {
  id: string;
  lever: Lever;
  question: string;
  settled_by: string;
  feeds: string | null;
  status: SeedStatus;
  promoted_to: string | null;
  produced_rows: string[];
  rejected_reason: string | null;
  source: string | null;
  created_at: string;
  updated_at: string;
}

export const isLever = (value: unknown): value is Lever => typeof value === "string" && (LEVERS as readonly string[]).includes(value);
export const isStatus = (value: unknown): value is SeedStatus =>
  typeof value === "string" && (STATUSES as readonly string[]).includes(value);

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const TOO_LONG = 4_000;

/**
 * Constant-time key comparison.
 *
 * The length check a naive `===` hides is not the only leak: comparing strings aborts at the first
 * differing byte. Hashing both sides to a fixed 32 bytes first means the comparison runs over two
 * buffers of equal length whatever the attacker sends, and `timingSafeEqual` does the rest.
 */
export function keysMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

export type KeyCheck = { ok: true } | { ok: false; status: 401 | 503; error: string };

/**
 * The write-key gate, with the two failures kept apart.
 *
 * **No server key is a 503**, not a 401 and never an accept: a deployment where `MANIFEST_KEY` is absent
 * cannot authenticate anyone, so the honest answer is "this endpoint is not open", named in the body.
 * **A missing or wrong client key is a 401**: the operator's curl is wrong, the deployment is fine.
 */
export function checkManifestKey(request: Request): KeyCheck {
  const expected = process.env.MANIFEST_KEY ?? "";
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error:
        "the manifest key is not configured on this deployment (MANIFEST_KEY is required); no seed was read or changed",
    };
  }
  const provided = request.headers.get("x-manifest-key") ?? "";
  if (!provided) return { ok: false, status: 401, error: "x-manifest-key is required" };
  if (!keysMatch(provided, expected)) return { ok: false, status: 401, error: "x-manifest-key is wrong" };
  return { ok: true };
}

export interface SeedInput {
  id?: string;
  lever: Lever;
  question: string;
  settled_by: string;
  feeds?: string | null;
  source?: string | null;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/** Validate the JSON body of `POST /api/seeds`. Returns every problem at once, not the first. */
export function parseSeedInput(body: unknown): ParseResult<SeedInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: ["the body must be a JSON object"] };
  }
  const row = body as Record<string, unknown>;
  const errors: string[] = [];

  const lever = trimmed(row.lever).toUpperCase();
  if (!isLever(lever)) errors.push('lever must be one of "D", "R", "T", "P"');

  const question = trimmed(row.question);
  if (!question) errors.push("question must be a non-empty string");
  else if (question.length > TOO_LONG) errors.push(`question is longer than ${TOO_LONG} characters`);

  const settledBy = trimmed(row.settled_by);
  if (!settledBy) errors.push("settled_by must name what would answer the question");
  else if (settledBy.length > TOO_LONG) errors.push(`settled_by is longer than ${TOO_LONG} characters`);

  let id: string | undefined;
  if (row.id !== undefined && row.id !== null) {
    id = trimmed(row.id);
    if (!ID_PATTERN.test(id)) errors.push("id must be 1–64 characters: letters, digits, dot, colon, dash, underscore");
  }

  const feeds = row.feeds === undefined || row.feeds === null ? null : trimmed(row.feeds);
  if (feeds !== null && feeds.length > TOO_LONG) errors.push(`feeds is longer than ${TOO_LONG} characters`);

  const source = row.source === undefined || row.source === null ? null : trimmed(row.source);
  if (source !== null && source.length > 500) errors.push("source is longer than 500 characters");

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { id, lever: lever as Lever, question, settled_by: settledBy, feeds, source },
  };
}

export interface SeedPatch {
  status?: SeedStatus;
  promoted_to?: string | null;
  produced_rows?: string[];
  rejected_reason?: string | null;
}

export type ParsedPatch = { ok: true; patch: SeedPatch; columns: Record<string, unknown> } | { ok: false; errors: string[] };

const ROW_ID = /^[A-Za-z0-9_#./-]{1,80}$/;

/**
 * Validate a `PATCH /api/seeds/:id` body.
 *
 * Three moves, one rule that is not negotiable: **a rejection needs a reason**. A rejected seed with no
 * reason is a seed someone re-files, which is the queue this project keeps paying for.
 */
export function parseSeedPatch(body: unknown): ParsedPatch {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: ["the body must be a JSON object"] };
  }
  const row = body as Record<string, unknown>;
  const errors: string[] = [];
  const patch: SeedPatch = {};

  if (row.status !== undefined) {
    const status = trimmed(row.status);
    if (!isStatus(status) || status === "open") errors.push('status must be "promoted", "rejected" or "answered"');
    else patch.status = status;
  }

  if (row.action !== undefined) {
    const action = trimmed(row.action);
    const mapped =
      action === "promote" ? "promoted" : action === "reject" ? "rejected" : action === "answer" ? "answered" : null;
    if (!mapped) errors.push('action must be "promote", "reject" or "answer"');
    else if (patch.status && patch.status !== mapped) errors.push("status and action disagree");
    else patch.status = mapped;
  }

  if (row.promoted_to !== undefined) {
    const value = trimmed(row.promoted_to);
    if (!value) errors.push("promoted_to must be a non-empty research-queue id when present");
    else if (value.length > 200) errors.push("promoted_to is longer than 200 characters");
    else patch.promoted_to = value;
  }

  if (row.rejected_reason !== undefined) {
    const value = trimmed(row.rejected_reason);
    if (!value) errors.push("rejected_reason must be a non-empty sentence when present");
    else if (value.length > TOO_LONG) errors.push(`rejected_reason is longer than ${TOO_LONG} characters`);
    else patch.rejected_reason = value;
  }

  if (row.produced_rows !== undefined) {
    if (!Array.isArray(row.produced_rows)) {
      errors.push("produced_rows must be an array of backlog ids");
    } else {
      const rows: string[] = [];
      for (const item of row.produced_rows) {
        const value = trimmed(item);
        if (!ROW_ID.test(value)) errors.push(`produced_rows entry ${JSON.stringify(item)} is not a backlog id`);
        else if (!rows.includes(value)) rows.push(value);
      }
      patch.produced_rows = rows;
    }
  }

  // A reasonless rejection is the one failure worth its own sentence.
  if (patch.status === "rejected" && !patch.rejected_reason) {
    errors.push("a rejected seed must carry rejected_reason — a rejection with no reason is a seed someone re-files");
  }

  if (!patch.status && patch.promoted_to === undefined && patch.produced_rows === undefined && patch.rejected_reason === undefined) {
    errors.push('nothing to change: send status/action, promoted_to, rejected_reason or produced_rows');
  }

  if (errors.length) return { ok: false, errors };

  const columns: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) columns.status = patch.status;
  if (patch.promoted_to !== undefined) columns.promoted_to = patch.promoted_to;
  if (patch.produced_rows !== undefined) columns.produced_rows = patch.produced_rows;
  if (patch.rejected_reason !== undefined) columns.rejected_reason = patch.rejected_reason;
  return { ok: true, patch, columns };
}

/** Build the PostgREST query string for the list endpoint from already-validated filters. */
export function seedsQuery(filters: { status?: SeedStatus; lever?: Lever }): string {
  const parts = [SEED_SELECT, "order=lever.asc,id.asc"];
  if (filters.status) parts.push(`status=eq.${filters.status}`);
  if (filters.lever) parts.push(`lever=eq.${filters.lever}`);
  return parts.join("&");
}

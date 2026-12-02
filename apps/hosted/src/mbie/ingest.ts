/**
 * Ingestion: pull, normalise, version, diff.
 *
 * This is the half of the product the plan says matters. It runs on a schedule, off the request
 * path, and writes an immutable version plus a diff row. The endpoint only ever reads the newest
 * version, so a slow or unavailable MBIE never delays a paying caller and a buyer never receives a
 * record that was assembled during their request.
 *
 * **The scheduled trigger is deployment wiring, not this module.** The repository's Worker already
 * has a daily cron for its telemetry heartbeat; an operator runbook can call `ingestEntity` for a
 * watchlist with the same credentials. This module is deliberately callable from a script, a cron
 * or a queue consumer, and it does not assume a particular scheduler.
 *
 * A diff change is computed from the record's *facts*, not from the freshness stamp. `verifiedAt`
 * and `provenance.observedAt` change on every pull by definition; treating those as a data change
 * would fill the diff log with noise and make the history useless.
 */

import { fetchEntityBundle, MBIE_NZBN_API_BASE, type MbieEnv } from "./client.js";
import { normaliseEntity, type NzEntityRecord } from "./normalise.js";

export interface VersionedRecord {
  version: number;
  record: NzEntityRecord | null;
}

export interface EntityIngestWriter {
  /** Newest stored version, or `{ version: 0, record: null }` when there is none. */
  latest(nzbn: string): Promise<{ ok: true; value: VersionedRecord } | { ok: false; detail: string }>;
  /** Append one immutable version. A failed write must be reported, never silently dropped. */
  append(input: {
    nzbn: string;
    version: number;
    record: NzEntityRecord;
    payloadSha256: string;
    sourceVersion: string | null;
    verifiedAt: string;
    changedFields: string[];
    diff: DiffEntry[];
  }): Promise<{ ok: true } | { ok: false; detail: string }>;
}

export interface DiffEntry {
  field: string;
  from: unknown;
  to: unknown;
}

export interface IngestResult {
  nzbn: string;
  version: number;
  changedFields: string[];
  record: NzEntityRecord;
  payloadSha256: string;
}

/** The fields whose change is a fact about the entity. Freshness/provenance are excluded on purpose. */
function businessProjection(record: NzEntityRecord): Record<string, unknown> {
  return {
    identity: record.identity,
    status: record.status,
    dates: record.dates,
    directors: record.directors,
    filings: record.filings,
    insolvencyEvent: record.insolvencyEvent,
    sourceVersion: record.freshness.sourceVersion,
    notes: record.notes,
  };
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .filter((key) => object[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stable(object[key])}`)
    .join(",")}}`;
}

/**
 * Compare two records on their facts.
 *
 * A first version reports every top-level fact as changed; that is how a new row is recorded in the
 * history rather than appearing as if it had always existed. An unchanged pull reports no fields.
 */
export function diffRecords(previous: NzEntityRecord | null, next: NzEntityRecord): DiffEntry[] {
  const before = previous === null ? {} : businessProjection(previous);
  const after = businessProjection(next);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();

  const changes: DiffEntry[] = [];
  for (const key of keys) {
    const from = before[key];
    const to = after[key];
    if (stable(from) === stable(to)) continue;
    changes.push({ field: key, from: from ?? null, to: to ?? null });
  }
  return changes;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sourceVersionFrom(raw: Record<string, unknown>): string | null {
  const value = raw.lastUpdatedDate ?? raw.sourceVersion ?? raw.version;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * One ingestion step for one NZBN.
 *
 * The path is: fetch (client, key required) → normalise (dated, source-versioned) → read previous →
 * compute diff → append. The caller owns the watchlist and the schedule; this function owns the
 * discipline, including refusing a keyless run before any network call.
 */
export async function ingestEntity(
  nzbn: string,
  env: MbieEnv | undefined,
  writer: EntityIngestWriter,
  options: {
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
    now?: () => Date;
  } = {},
): Promise<IngestResult> {
  const raw = await fetchEntityBundle(nzbn, env, options.fetchImpl ?? fetch);
  const verifiedAt = (options.now?.() ?? new Date()).toISOString();
  const sourceVersion = sourceVersionFrom(raw);
  const record = normaliseEntity(raw, {
    verifiedAt,
    ...(sourceVersion !== null ? { sourceVersion } : {}),
    sourceUrl: `${MBIE_NZBN_API_BASE}/entities/${encodeURIComponent(nzbn)}`,
  });

  const previous = await writer.latest(nzbn);
  if (!previous.ok) throw new Error(`ingestion could not read the previous version: ${previous.detail}`);

  const version = previous.value.version + 1;
  const diff = diffRecords(previous.value.record, record);
  const payloadSha256 = await sha256Hex(stable(raw));

  const appended = await writer.append({
    nzbn,
    version,
    record,
    payloadSha256,
    sourceVersion,
    verifiedAt,
    changedFields: diff.map((entry) => entry.field),
    diff,
  });
  if (!appended.ok) throw new Error(`ingestion could not append version ${version}: ${appended.detail}`);

  return {
    nzbn,
    version,
    changedFields: diff.map((entry) => entry.field),
    record,
    payloadSha256,
  };
}

/**
 * Snapshot bytes and byte-range reads for a dataset mint (#1279).
 *
 * A preview mint's `fetch:` handler re-fetches the source on every paid call and returns the first 64 KB. A dataset
 * mint stores one copy of the source at mint, so later paid calls read stable bytes and can advance through them with
 * `?offset=` or `?range=`. This module keeps the range arithmetic and the store interface pure so both can be tested
 * without a database or a network; the Supabase-backed store lives in `snapshot-store.ts`.
 */
import { DATASET_MAX_BYTES } from "./tier";

/** One stored snapshot. `bytes` is the exact body read at mint, not a re-fetch. */
export interface SnapshotRecord {
  id: string;
  bytes: Uint8Array;
  contentType: string | null;
  rows: number | null;
  createdAt: string;
}

export type SnapshotPutResult = { ok: true } | { ok: false; reason: "too_large" | "write_failed"; detail: string };

export type SnapshotGetResult =
  | { ok: true; record: SnapshotRecord }
  | { ok: false; reason: "not_found" | "unreadable" };

export interface SnapshotStore {
  put(record: SnapshotRecord): Promise<SnapshotPutResult>;
  get(id: string): Promise<SnapshotGetResult>;
}

/** In-memory store for tests and local routes. Never the production store. */
export function createMemorySnapshotStore(): SnapshotStore & { entries: Map<string, SnapshotRecord> } {
  const entries = new Map<string, SnapshotRecord>();
  return {
    entries,
    async put(record) {
      if (record.bytes.byteLength > DATASET_MAX_BYTES) {
        return {
          ok: false,
          reason: "too_large",
          detail: `the snapshot is ${record.bytes.byteLength} bytes; the largest dataset tier holds ${DATASET_MAX_BYTES} bytes`,
        };
      }
      entries.set(record.id, {
        ...record,
        bytes: new Uint8Array(record.bytes),
      });
      return { ok: true };
    },
    async get(id) {
      const record = entries.get(id);
      return record ? { ok: true, record } : { ok: false, reason: "not_found" };
    },
  };
}

/** The default paid-read chunk: the same 64 KB cap a preview `fetch:` reply has always used. */
export const SNAPSHOT_CHUNK_BYTES = 65_536;

export type SnapshotSlice =
  | { ok: true; start: number; end: number; bytes: Uint8Array; nextOffset: number; eof: boolean }
  | { ok: false; status: 400 | 416; detail: string };

function parseNonNegativeInteger(value: string, name: string): { ok: true; value: number } | { ok: false; detail: string } {
  if (!/^\d+$/.test(value)) return { ok: false, detail: `${name} must be a non-negative whole number of bytes` };
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return { ok: false, detail: `${name} is too large to be a byte index` };
  return { ok: true, value: parsed };
}

/**
 * Parse `?offset=` / `?range=` into a half-open byte interval `[start, end)`.
 *
 * - `?offset=N` starts at byte N and returns up to 65,536 bytes (or `?length=` / `?limit=` fewer).
 * - `?range=start-end` is inclusive like HTTP `Range: bytes=start-end`; `start-` runs to the next chunk. A range
 *   longer than the 64 KB chunk is clamped to it, so one paid call never returns more than the reply cap.
 * - A snapshot has no implicit wrap-around: an offset at or past the end is 416, with the total byte size named.
 */
export function sliceSnapshot(record: SnapshotRecord, url: URL, chunkBytes = SNAPSHOT_CHUNK_BYTES): SnapshotSlice {
  const total = record.bytes.byteLength;
  const rangeParam = url.searchParams.get("range");
  const offsetParam = url.searchParams.get("offset");
  const lengthParam = url.searchParams.get("length") ?? url.searchParams.get("limit");

  if (rangeParam !== null && offsetParam !== null) {
    return { ok: false, status: 400, detail: "use either ?offset= or ?range=, not both" };
  }

  let start = 0;
  let requestedLength = chunkBytes;

  if (rangeParam !== null) {
    const raw = rangeParam.trim().replace(/^bytes=/i, "");
    const match = /^(\d+)-(\d*)$/.exec(raw);
    if (!match) {
      return { ok: false, status: 400, detail: "range must be start-end in inclusive bytes, e.g. ?range=0-65535" };
    }
    start = Number(match[1]);
    if (!Number.isSafeInteger(start)) return { ok: false, status: 400, detail: "range start is too large" };
    if (match[2] === "") {
      requestedLength = chunkBytes;
    } else {
      const inclusiveEnd = Number(match[2]);
      if (!Number.isSafeInteger(inclusiveEnd)) return { ok: false, status: 400, detail: "range end is too large" };
      if (inclusiveEnd < start) return { ok: false, status: 400, detail: "range end must be at or after its start" };
      requestedLength = inclusiveEnd - start + 1;
    }
  } else if (offsetParam !== null) {
    const parsed = parseNonNegativeInteger(offsetParam, "offset");
    if (!parsed.ok) return { ok: false, status: 400, detail: parsed.detail };
    start = parsed.value;
  }

  if (lengthParam !== null) {
    const parsed = parseNonNegativeInteger(lengthParam, "length");
    if (!parsed.ok) return { ok: false, status: 400, detail: parsed.detail };
    if (parsed.value === 0) return { ok: false, status: 400, detail: "length must be at least one byte" };
    requestedLength = parsed.value;
  }

  if (start >= total && total > 0) {
    return {
      ok: false,
      status: 416,
      detail: `offset ${start} is past the snapshot end (${total} bytes)`,
    };
  }

  const length = Math.min(requestedLength, chunkBytes);
  const end = Math.min(total, start + length);
  const bytes = record.bytes.slice(start, end);
  return {
    ok: true,
    start,
    end,
    bytes,
    nextOffset: end,
    eof: end >= total,
  };
}

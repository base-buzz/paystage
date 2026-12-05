import { NextResponse } from "next/server";

import served from "@/lib/socrata-records.generated.json";
import { assertServedRecord, findServedRecord, type ServedRecord, type ServedTable } from "@/lib/served-record";

/**
 * `GET /api/history/record?dataset=<slug>&key=<value>[&date=YYYY-MM-DD]`
 *
 * The served face of the snapshot series (#669). Every response carries `snapshot_id` — the
 * `<slug>@<date>#sha256:<hash>` id derived from the snapshot's own content hash and date — beside the
 * `content_hash` and the committed file. A caller who disputes a value can resolve it to bytes with a
 * hash and a date, and a rebuild of those bytes must produce the same records.
 *
 * The route reads the generated table, not the filesystem: the Worker has no checkout. The table is
 * rebuilt from the snapshots by `node bin/socrata-snapshot.mjs --records` and the CI guard fails when
 * it does not re-derive byte-identically.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

const TABLE = served as unknown as ServedTable;

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const dataset = (url.searchParams.get("dataset") ?? "").trim();
  const key = (url.searchParams.get("key") ?? "").trim();
  const date = (url.searchParams.get("date") ?? "").trim() || undefined;

  if (!dataset || !key) {
    return NextResponse.json(
      {
        ok: false,
        reason: "usage",
        error: "Pass dataset and key, for example ?dataset=sf-green-roofs&key=1 (optionally &date=YYYY-MM-DD).",
        snapshot_id: null,
      },
      { status: 400, headers: NO_STORE },
    );
  }

  let record: ServedRecord | null;
  try {
    record = findServedRecord(TABLE.records, { dataset, key, date });
    if (record) assertServedRecord(record);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        reason: "invalid_provenance",
        error: error instanceof Error ? error.message : String(error),
        snapshot_id: null,
      },
      { status: 500, headers: NO_STORE },
    );
  }

  if (!record) {
    return NextResponse.json(
      {
        ok: false,
        reason: "not_in_snapshot",
        dataset,
        key,
        date: date ?? null,
        error: "No captured snapshot on or before that date holds this key. The series is a baseline; an absent key is not a value.",
        snapshot_id: null,
      },
      { status: 404, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    { ok: true, record },
    { status: 200, headers: { ...NO_STORE, "x-snapshot-id": record.snapshot_id, "x-content-hash": record.content_hash } },
  );
}

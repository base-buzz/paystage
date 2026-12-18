import "server-only";

import { randomUUID } from "node:crypto";

import { insertRow, selectRowsStrict, type WriteResult } from "@/lib/supabase";

import {
  ABUSE_QUEUE_NAME,
  responseDueAt,
  responseHoursFor,
  type ReportInput,
  type ReportRow,
} from "./report";

export type CreateReportResult =
  | { ok: true; row: ReportRow }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "conflict" | "not_found" | "unreachable" };

/**
 * Write one report into the named queue. The row is the queue entry: `queue`, `status: "open"` and `response_due_at`
 * are set here, so the published response time is a recorded obligation rather than a sentence on a page.
 */
export async function createReport(
  input: ReportInput,
  deps: { insert?: typeof insertRow; now?: Date } = {},
): Promise<CreateReportResult> {
  const insert = deps.insert ?? insertRow;
  const createdAt = (deps.now ?? new Date()).toISOString();
  const responseHours = responseHoursFor(input.category);
  const row: ReportRow = {
    id: randomUUID(),
    created_at: createdAt,
    queue: ABUSE_QUEUE_NAME,
    category: input.category,
    endpoint_ref: input.endpointRef,
    endpoint_slug: input.endpointSlug,
    detail: input.detail,
    reporter_contact: input.reporterContact,
    content_hash: input.contentHash,
    status: "open",
    response_hours: responseHours,
    response_due_at: responseDueAt(input.category, new Date(createdAt)),
    decision: null,
    decided_by: null,
    decided_at: null,
  };

  const result = (await insert("mint_reports", row as unknown as Record<string, unknown>)) as WriteResult<ReportRow>;
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, row: result.row };
}

export type ListReportsResult =
  | { ok: true; rows: ReportRow[] }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

/** Operator read of the open queue, oldest first. Same service-role read the other admin routes use. */
export async function listOpenReports(): Promise<ListReportsResult> {
  const result = await selectRowsStrict<ReportRow>(
    "mint_reports",
    "select=*&status=eq.open&order=created_at.asc&limit=200",
  );
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, rows: result.rows };
}

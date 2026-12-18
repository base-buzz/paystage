import { NextResponse } from "next/server";

import {
  ABUSE_FALLBACK_EMAIL,
  ABUSE_QUEUE_NAME,
  parseReportInput,
  responseTimeTextFor,
} from "@/lib/mint/report";
import { createReport } from "@/lib/mint/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/**
 * `POST /api/mint/report` — write one report into the named queue.
 *
 * The response names the queue and the response window the row was written with, so a reporter has a recorded due
 * time rather than a best-effort promise. If the store is not configured or unreachable, the route fails closed and
 * names the fallback mailbox instead of pretending the report reached a queue that does not exist.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, errors: ["the body is not JSON"], queue: ABUSE_QUEUE_NAME, fallbackEmail: ABUSE_FALLBACK_EMAIL },
      { status: 400, headers: NO_STORE },
    );
  }

  const parsed = parseReportInput(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, errors: parsed.errors, queue: ABUSE_QUEUE_NAME, fallbackEmail: ABUSE_FALLBACK_EMAIL },
      { status: 400, headers: NO_STORE },
    );
  }

  const created = await createReport(parsed.report);
  if (!created.ok) {
    return NextResponse.json(
      {
        ok: false,
        reason: created.reason,
        detail: `the report queue could not be written; email the same details to ${ABUSE_FALLBACK_EMAIL}`,
        queue: ABUSE_QUEUE_NAME,
        fallbackEmail: ABUSE_FALLBACK_EMAIL,
      },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      id: created.row.id,
      queue: created.row.queue,
      category: created.row.category,
      endpointSlug: created.row.endpoint_slug,
      responseTime: responseTimeTextFor(created.row.category),
      responseDueAt: created.row.response_due_at,
    },
    { status: 201, headers: NO_STORE },
  );
}

import { NextResponse } from "next/server";

import { ABUSE_QUEUE_NAME } from "@/lib/mint/report";
import { listOpenReports } from "@/lib/mint/report-store";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/**
 * `GET /api/admin/mint/reports` — the operator read of the named abuse queue.
 *
 * Same SIWE session and operator allowlist gate as the rest of `/api/admin`. Reports can hold a reporter's contact
 * details, so there is no public read path; `/api/mint/report` is the write side and this is the human side.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new NextResponse(refused.body, { status: refused.status, headers: refused.headers });
  }

  const result = await listOpenReports();
  if (!result.ok) {
    const detail =
      result.reason === "not_configured" || result.reason === "no_service_key"
        ? "the report queue store is not configured on this deployment"
        : "the report queue could not be read just now";
    return NextResponse.json(
      { ok: false, reason: result.reason, detail, queue: ABUSE_QUEUE_NAME },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    { ok: true, queue: ABUSE_QUEUE_NAME, count: result.rows.length, reports: result.rows },
    { headers: NO_STORE },
  );
}

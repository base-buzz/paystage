import { NextResponse } from "next/server";

import { readTelemetryManager } from "@/lib/admin-telemetry-manager";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/telemetry-manager` — the Telemetry Manager snapshot behind the Machine tab's host, traffic,
 * alert, waiting-on-Dave and schedule-health panels (#1614).
 *
 * The page imports `readTelemetryManager()` directly, so there is one read implementation and no self-fetch.
 * The endpoint exists as the Worker proxy for the same snapshot; it is server-side only and operator-only,
 * the same `authorizeSiftRequest` gate as `/api/admin/overview` and `/api/admin/daily`. A refused caller gets
 * a 401 body naming the next step, and a failed read is a named `state` with `snapshot: null` — never an empty
 * snapshot a consumer could read as zero.
 */
export async function GET(request: Request) {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new NextResponse(refused.body, { status: refused.status, headers: refused.headers });
  }

  try {
    const payload = await readTelemetryManager();
    return NextResponse.json(payload, {
      headers: {
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch {
    return NextResponse.json(
      { state: "unreachable", snapshot: null },
      { status: 500, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }
}

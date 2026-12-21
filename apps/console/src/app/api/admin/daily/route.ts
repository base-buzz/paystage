import { NextResponse } from "next/server";

import { parseAdminDailyWindow, readAdminDaily } from "@/lib/admin-daily";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/daily?window=24h|7d|30d` — the `admin_daily` rollup for the three wave-1 gap panels
 * (queue state mix over time, oldest-claim age, requests/day per property; #1328).
 *
 * The series come from the table written by the hourly loop tick, not from a second query; each series
 * carries the reader it mirrors. The page may import `readAdminDaily` directly; this endpoint exists so
 * the charts page can read the table with no extra server code beyond fetching it.
 *
 * **Server-side only and operator-only**, the same `authorizeSiftRequest` gate as `/api/admin/overview`:
 * the table is read with the service key/loop path, which must never reach a browser. An unread table
 * is a named `read.state`, never an empty series that looks like a measured zero.
 */
export async function GET(request: Request) {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new NextResponse(refused.body, { status: refused.status, headers: refused.headers });
  }

  const url = new URL(request.url);
  const window = parseAdminDailyWindow(url.searchParams.get("window"));

  try {
    const payload = await readAdminDaily(window);
    return NextResponse.json(payload, {
      headers: {
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch {
    return NextResponse.json(
      {
        window,
        readAt: new Date().toISOString(),
        read: { state: "unreachable", n: null },
        days: [],
        recordingSince: null,
        recordedDays: 0,
        recordedDaysByFamily: { queueStates: 0, oldestClaimAge: 0, propertyTraffic: 0 },
        ready: false,
        queueStates: [],
        oldestClaimAge: null,
        propertyTraffic: [],
        n: null,
      },
      { status: 500, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }
}

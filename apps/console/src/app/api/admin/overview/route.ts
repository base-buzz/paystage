import { NextResponse } from "next/server";

import { OVERVIEW_WINDOWS, parseWindowParam, readOverview } from "@/lib/admin-overview";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/overview?window=24h|7d|30d` — the single server-side read behind the dashboard's
 * fire banner, four cards, the two time-series charts and the actionable table (plan §8.1).
 *
 * **The window is a contract, not a hint.** A missing value is 24h (a control may be omitted); a value
 * that is not one of the three is a `400` whose body names every allowed value. Row #1138 asks for that
 * explicitly: a typo must not silently return a 24h measurement labelled as something else. The page's
 * own parser stays lenient so a hand-edited URL still renders, but this endpoint does not pretend.
 *
 * The page calls `readOverview()` directly, so there is one read implementation and no self-fetch. The
 * endpoint exists because the page is not the only reader this payload will have, and because a second
 * server path that re-derived these numbers is exactly the drift the plan refuses.
 *
 * **Server-side only and operator-only.** It reads with the service key and the loop bearer token;
 * neither may reach a browser. `authorizeSiftRequest` is the same gate the page and middleware use.
 * A refused caller gets a 401 body that names the next step, with `no-store` and `noindex`.
 */
export async function GET(request: Request) {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new NextResponse(refused.body, { status: refused.status, headers: refused.headers });
  }

  const url = new URL(request.url);
  const parsed = parseWindowParam(url.searchParams.get("window"));
  if (!parsed.ok) {
    return NextResponse.json(
      {
        error: "unknown window",
        received: parsed.received,
        allowed: [...parsed.allowed],
        message: `window must be one of ${parsed.allowed.join(", ")} (omit it for ${OVERVIEW_WINDOWS[0]})`,
      },
      { status: 400, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }

  try {
    const payload = await readOverview(parsed.window);
    return NextResponse.json(payload, {
      headers: {
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch {
    // `readOverview` names its own failures, so this is the last resort: still a JSON body with the
    // banner explicitly unknown, never a 0 that a consumer could read as a measurement.
    return NextResponse.json(
      {
        window: parsed.window,
        generated_at: new Date().toISOString(),
        fire: { status: "unknown", reasons: ["the overview read failed unexpectedly"] },
        kpis: [],
        zero_states: [],
        decisions: { state: "unavailable", window: parsed.window, computed_at: null, buckets: [], series: [], total: 0, n: null, note: "the overview read failed unexpectedly" },
        loop_chart: {
          state: "unavailable",
          window: parsed.window,
          computed_at: null,
          buckets: [],
          throughput: [],
          queue_waiting: [],
          jam: [],
          jam_buckets: [],
          axes: ["closures", "queue_waiting"],
          shapes: ["solid", "dashed"],
          total_closures: 0,
          peak_queue: null,
          jam_hours: 0,
          reported: 0,
          note: "the overview read failed unexpectedly",
        },
        actions: { state: "unavailable", window: parsed.window, computed_at: null, rows: [], n: null, note: "the overview read failed unexpectedly" },
      },
      { status: 500, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }
}

import { NextResponse } from "next/server";

import { parseWindow, readOverview } from "@/lib/admin-overview";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/overview?window=24h|7d|30d` — the single server-side read behind the dashboard's
 * fire banner and four cards (plan §8.1).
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
  const window = parseWindow(url.searchParams.get("window"));

  try {
    const payload = await readOverview(window);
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
        window,
        generated_at: new Date().toISOString(),
        fire: { status: "unknown", reasons: ["the overview read failed unexpectedly"], attention: [] },
        kpis: [],
        zero_states: [],
      },
      { status: 500, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }
}

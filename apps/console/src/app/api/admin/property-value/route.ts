import { NextResponse } from "next/server";

import { readEffortConversion } from "@/lib/property-value";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/**
 * `GET /api/admin/property-value` — the effort-vs-conversion scatter's two joined reads (#1000).
 *
 * The dashboard page calls `readEffortConversion()` directly, so there is one implementation and no
 * self-fetch; this endpoint exists for the same reason `/api/admin/overview` does, so a second reader
 * gets the same payload instead of re-deriving the join.
 *
 * Operator-only, with the same gate as the page and the middleware. An unavailable read is the
 * payload's named state (a source and a reason), never a scatter of zeros: a 200 with
 * `state: "unavailable"` is honest, and an empty list would be read as "no property converts".
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }

  const data = await readEffortConversion();
  return NextResponse.json(data, { headers: NO_STORE });
}

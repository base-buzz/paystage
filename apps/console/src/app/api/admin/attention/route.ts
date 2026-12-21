import { NextResponse } from "next/server";

import { readOverview } from "@/lib/admin-overview";
import { raiseAttention } from "@/lib/admin-attention-store";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `POST /api/admin/attention` — the headless trigger for the ATTENTION → response loop (#1848).
 *
 * The Now tab already raises events when it renders; this endpoint lets the hourly loop tick (or a
 * curl from the host) do the same without an operator browser. It reads the same overview, records one
 * pending `public.admin_attention` event per classified reason (deduped by key), and returns the
 * classified reasons. It does not file rows or message the CoS — that is `scripts/attention-response.mjs`
 * on the host, which drains the pending events.
 *
 * Auth: the operator session (same gate as the other admin routes) or a bearer
 * `ADMIN_ATTENTION_TOKEN` (falling back to `LOOP_API_TOKEN` when that variable is set, so the host
 * tick can use the token it already holds).
 */
function internalBearer(request: Request): boolean {
  const expected = process.env.ADMIN_ATTENTION_TOKEN?.trim() || process.env.LOOP_API_TOKEN?.trim();
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${expected}`;
}

export async function POST(request: Request) {
  if (!internalBearer(request)) {
    const auth = await authorizeSiftRequest(request);
    if (!auth.ok) {
      const refused = siftUnauthorized(auth);
      return new NextResponse(refused.body, { status: refused.status, headers: refused.headers });
    }
  }

  try {
    const overview = await readOverview("24h");
    const inserted = await raiseAttention(overview.fire.attention);
    return NextResponse.json(
      {
        status: overview.fire.status,
        inserted,
        attention: overview.fire.attention,
        reasons: overview.fire.reasons,
      },
      { headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  } catch {
    return NextResponse.json(
      { status: "unknown", inserted: 0, attention: [], reasons: ["the attention read failed unexpectedly"] },
      { status: 500, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
    );
  }
}

import { NextResponse } from "next/server";

import { loadReferralMatrix } from "@/lib/referral-matrix";
import { authorizeSiftRequest } from "@/lib/sift-auth";

/**
 * `GET /api/admin/referrals` — the read behind the 7×7 referral matrix (#999).
 *
 * Same session and allowlist as every other admin surface (`authorizeSiftRequest`), and the middleware also
 * classifies this path as an internal console route, so a signed-out request is refused twice rather than once.
 * The route check is the one that makes the contract true in a unit test and behind a direct Worker invocation:
 * **401, no rows, no counts.**
 *
 * The store has no referral source yet (see `lib/referral-matrix.ts`); the response says so and returns no data
 * rather than an empty set that a caller could mistake for a measured zero.
 */
export const dynamic = "force-dynamic";

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
} as const;

export async function GET(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: "unauthorized", reason: auth.reason },
      { status: 401, headers: HEADERS },
    );
  }

  const state = await loadReferralMatrix();
  return NextResponse.json(
    {
      windowDays: state.windowDays,
      source: state.source,
      status: state.status,
      ...(state.status === "available"
        ? { rows: state.pairs }
        : { reason: state.reason, message: state.message, rows: [] }),
    },
    { headers: HEADERS },
  );
}

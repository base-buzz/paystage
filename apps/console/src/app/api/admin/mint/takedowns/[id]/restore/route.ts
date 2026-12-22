import { NextResponse } from "next/server";

import { restoreTakedown } from "@/lib/mint/takedown-store";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function crossOrigin(request: Request): Response | null {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: HEADERS });
      }
    } catch {
      return NextResponse.json({ ok: false, error: "invalid_origin" }, { status: 400, headers: HEADERS });
    }
  }
  return null;
}

/**
 * `POST /api/admin/mint/takedowns/<id>/restore` — lift one suspension with a recorded reason.
 *
 * The complaint row stays; the restore adds who/when/why to it. A restored row no longer matches the active-takedown
 * filter, so the endpoint and its listing answer again while every other record is unchanged.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }
  const cross = crossOrigin(request);
  if (cross) return cross;

  const { id } = await context.params;
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json", detail: "the body is not JSON" }, { status: 400, headers: HEADERS });
  }
  const reason = (body as { reason?: unknown } | null)?.reason;
  if (typeof reason !== "string" || reason.trim() === "") {
    return NextResponse.json({ ok: false, error: "reason_required", detail: "a restore reason is required" }, { status: 400, headers: HEADERS });
  }

  const restored = await restoreTakedown(id, auth.address ?? (auth.identity ? `${auth.identity.provider}:${auth.identity.subject}` : "oauth"), reason);
  if (!restored.ok) {
    const status =
      restored.reason === "invalid_id" || restored.reason === "invalid_reason"
        ? 400
        : restored.reason === "not_found"
          ? 404
          : restored.reason === "forbidden"
            ? 403
            : 503;
    return NextResponse.json({ ok: false, error: restored.reason, detail: restored.detail }, { status, headers: HEADERS });
  }
  return NextResponse.json({ ok: true, record: restored.row }, { headers: HEADERS });
}

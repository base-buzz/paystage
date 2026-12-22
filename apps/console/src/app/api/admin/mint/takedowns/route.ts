import { NextResponse } from "next/server";

import { readHostedEndpoint } from "@/lib/hosted-registry";
import { parseTakedownRequest } from "@/lib/mint/takedown";
import { createTakedown, activeTakedownFor, listTakedowns } from "@/lib/mint/takedown-store";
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
 * `GET /api/admin/mint/takedowns` — the operator view of the takedown register (#1243).
 *
 * With `?endpoint=<slug>`, returns the live suspension for that one endpoint. Otherwise lists the most recent
 * records, including declined complaints and restored suspensions. Same SIWE session + allowlist gate as every other
 * admin route (`authorizeSiftRequest`); the table is service-role only.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }

  const url = new URL(request.url);
  const endpoint = url.searchParams.get("endpoint")?.trim().toLowerCase();
  if (endpoint) {
    const live = await activeTakedownFor(endpoint);
    if (!live.ok) {
      return NextResponse.json({ ok: false, error: live.reason }, { status: 503, headers: HEADERS });
    }
    return NextResponse.json({ ok: true, endpoint, active: live.takedown }, { headers: HEADERS });
  }

  const limit = Number(url.searchParams.get("limit") ?? "200");
  const listed = await listTakedowns(Number.isFinite(limit) ? limit : 200);
  if (!listed.ok) {
    return NextResponse.json({ ok: false, error: listed.reason }, { status: 503, headers: HEADERS });
  }
  return NextResponse.json({ ok: true, rows: listed.rows }, { headers: HEADERS });
}

/**
 * `POST /api/admin/mint/takedowns` — enter one complaint/action against one wrapped endpoint.
 *
 * This is the whole takedown: one INSERT into the pre-created register. It names one endpoint slug, records who
 * asked, when, what was removed and why, and (for `action: "suspended"`) publishes the seller notice and makes
 * `/api/hosted/<slug>` answer 451 with that notice. No other endpoint row is touched.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }
  const cross = crossOrigin(request);
  if (cross) return cross;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json", detail: "the body is not JSON" }, { status: 400, headers: HEADERS });
  }

  const parsed = parseTakedownRequest(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: "invalid_request", errors: parsed.errors }, { status: 400, headers: HEADERS });
  }

  // A complaint must name an endpoint that exists; it never creates one or matches by pattern.
  const endpoint = await readHostedEndpoint(parsed.request.endpointSlug);
  if (!endpoint.ok) {
    return NextResponse.json({ ok: false, error: endpoint.reason }, { status: 503, headers: HEADERS });
  }
  if (!endpoint.endpoint) {
    return NextResponse.json(
      { ok: false, error: "unknown_endpoint", detail: `no hosted endpoint is registered as ${parsed.request.endpointSlug}` },
      { status: 404, headers: HEADERS },
    );
  }

  const created = await createTakedown(parsed.request, auth.address ?? (auth.identity ? `${auth.identity.provider}:${auth.identity.subject}` : "oauth"));
  if (!created.ok) {
    const status = created.reason === "conflict" ? 409 : created.reason === "forbidden" ? 403 : 503;
    return NextResponse.json({ ok: false, error: created.reason, detail: created.detail }, { status, headers: HEADERS });
  }
  return NextResponse.json(
    {
      ok: true,
      record: created.row,
      endpointUrl: new URL(`/api/hosted/${created.row.endpoint_slug}`, request.url).href,
      suspended: created.row.action === "suspended",
    },
    { status: 201, headers: HEADERS },
  );
}

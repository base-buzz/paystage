import { NextResponse } from "next/server";

import {
  CONVERSION_METRICS,
  readConversionCounts,
  recordConversion,
  type ConversionWindow,
} from "@/lib/property-conversions";
import { authorizeSiftRequest, siftUnauthorized } from "@/lib/sift-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function parseWindow(raw: string | null): ConversionWindow {
  return raw === "week" ? "week" : "day";
}

/**
 * `POST /api/property/conversion` — record one conversion for one property (#1008).
 *
 * Behind the same `authorizeSiftRequest` gate the admin pages and `/api/admin/overview` use: this is an operator
 * write, not a public beacon, and a browser cannot reach it without the signed SIWE session.
 *
 * A refusal from `recordConversion` is a 400 naming the reason (unknown metric, missing property, invalid value,
 * unparseable instant, missing evidence). A write the store refused is a 503; a network failure is a 502. A refused
 * call never writes a row, and a missing property is never replaced with a default.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_body", error: "The body must be JSON." }, { status: 400, headers: NO_STORE });
  }

  const input = (body ?? {}) as Record<string, unknown>;
  const result = await recordConversion({
    property: input.property,
    metric: input.metric,
    value: input.value,
    at: input.at,
    evidence: input.evidence,
  });

  if (!result.ok) {
    const status = result.reason === "not_configured" ? 503 : result.reason === "write_failed" ? 503 : result.reason === "unreachable" ? 502 : 400;
    return NextResponse.json({ ok: false, reason: result.reason, error: result.detail }, { status, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, row: result.row }, { status: 201, headers: NO_STORE });
}

/**
 * `GET /api/property/conversion?window=day|week` — per-property conversion counts for the window.
 *
 * The default is `day` (last 24 hours); `week` is the last 7 days. The response names the exact `since`/`until` it
 * counted, so a reader never has to infer the window from the word. A read failure is a named state, not an empty
 * object that could be read as zero conversions.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const refused = siftUnauthorized(auth);
    return new Response(refused.body, { status: refused.status, headers: refused.headers });
  }

  const window = parseWindow(new URL(request.url).searchParams.get("window"));
  const result = await readConversionCounts({ window });

  if (!result.ok) {
    const status = result.reason === "not_configured" ? 503 : result.reason === "too_large" ? 422 : 502;
    return NextResponse.json({ ok: false, reason: result.reason, window }, { status, headers: NO_STORE });
  }

  return NextResponse.json(
    {
      ok: true,
      window: result.window,
      since: result.since,
      until: result.until,
      metrics: CONVERSION_METRICS,
      counts: result.counts,
    },
    { headers: NO_STORE },
  );
}

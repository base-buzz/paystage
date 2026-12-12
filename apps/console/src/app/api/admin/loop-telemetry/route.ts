import { NextResponse } from "next/server";

import { authorizeLoopReadToken, readLoopTelemetry } from "@/lib/loop-telemetry";
import { authorizeSiftRequest } from "@/lib/sift-auth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/loop-telemetry` — the loop's hourly performance, proxied from the host (#994).
 *
 * **Two accepted callers, one identity system.** A browser sends the existing `paystage_siwe_session` cookie, verified by
 * `authorizeSiftRequest` against the same allowlist every admin page uses. A non-browser caller (a check, a terminal) may present the
 * scoped `LOOP_TELEMETRY_READ_TOKEN` as a bearer token instead. Neither path is a new identity system: the token is a deployment
 * credential, not a user, and a missing token closes that path rather than opening it.
 *
 * **Fails closed.** A caller that proves neither gets `401` with a body that names no telemetry and no host detail. If the host is
 * unconfigured, refuses the stored token, or cannot be reached, the response is `503`/`502` with a generic error — never an empty `200`
 * that the page would draw as zeros, and never the host's error body, which could carry a connection string or a token.
 *
 * **The host payload is returned unchanged.** The route forwards the bytes `readLoopTelemetry` received, so a proxy cannot re-encode a
 * float or reorder a key and make the chart disagree with the API. The stored `LOOP_API_TOKEN` is sent only to the host and appears in
 * neither the response nor a log line.
 */
export async function GET(request: Request) {
  const session = await authorizeSiftRequest(request);
  const authorized = session.ok || (await authorizeLoopReadToken(request));
  if (!authorized) {
    return NextResponse.json(
      { error: "unauthorised", message: "Sign in with an operator wallet or present the scoped loop read token." },
      {
        status: 401,
        headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
      },
    );
  }

  const read = await readLoopTelemetry();
  if (!read.ok) {
    const configured = read.reason !== "not_configured";
    return NextResponse.json(
      {
        error: configured ? "loop_telemetry_unavailable" : "loop_telemetry_not_configured",
        message: configured
          ? "The host loop API could not be read."
          : "The host loop API is not configured on this deployment.",
      },
      {
        status: configured ? 502 : 503,
        headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
      },
    );
  }

  return new NextResponse(read.text, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

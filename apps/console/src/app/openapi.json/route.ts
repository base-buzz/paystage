import { NextResponse } from "next/server";
import { OPENAPI_DOCUMENT } from "../../../../hosted/src/routes/openapi";

/**
 * The apex copy of `/openapi.json` (#1149).
 *
 * It re-exports the API host's `OPENAPI_DOCUMENT` rather than maintaining a second, smaller
 * contract. The old hand-written copy listed only two operations while the API host served
 * seven paid ones and the intel402 routes, so an agent that read the apex contract learned a
 * different API from the one it could call. One source and two hosts, like `/.well-known/x402`.
 *
 * `servers` in the document still names `https://api.paystage.xyz`, because that is where the
 * routes are served; the apex document advertises them rather than pretending they live here.
 */
export const dynamic = "force-static";
export const revalidate = 3600;

export function GET() {
  return NextResponse.json(OPENAPI_DOCUMENT, {
    headers: {
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}

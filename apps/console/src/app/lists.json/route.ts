import { listsPayload } from "@/lib/lists-api";

/**
 * `/lists.json` — the deny lists as JSON (#1173).
 *
 * Served directly for a machine that wants a stable JSON URL, and via the middleware's content negotiation when a
 * caller sends `Accept: application/json` to `/lists`. Both read `listsPayload()`, which reads the same generated
 * manifest the `/lists` page renders, so the page and the API cannot disagree.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(listsPayload(), null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
      vary: "Accept",
    },
  });
}

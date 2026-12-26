import { boardJsonPayload } from "@/lib/board-json";

/**
 * `/board.json` — the board's ranking as JSON, with the metric, source and capture date on every row (#1096).
 *
 * It serves the committed ranking the board's default transfers table renders, built from the same
 * `market-rankings.ts` module as the page, so the endpoint cannot drift into a second copy. The `$schema` field
 * points at `/board.schema.json`, which describes this exact shape.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(boardJsonPayload(), null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
    },
  });
}

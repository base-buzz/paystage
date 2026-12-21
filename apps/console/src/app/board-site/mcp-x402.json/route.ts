import snapshot from "@/lib/mcp-x402-superset.generated.json";

/**
 * `/mcp-x402.json` — the same dated snapshot the `/mcp` page renders, for agents and other indexes.
 *
 * No request-time fetch: the committed snapshot is the measurement, and the page states its date.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(snapshot, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}

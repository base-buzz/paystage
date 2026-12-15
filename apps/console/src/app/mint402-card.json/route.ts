import { NextResponse } from "next/server";

import { mint402McpCard } from "@/lib/mint/mcp-card";

export const dynamic = "force-static";

/**
 * `mint402.xyz/.well-known/mcp.json` — rewritten here by the host rule in `middleware.ts` (#1260).
 *
 * Kept out of `public/` because a static file is host-blind: the same `/.well-known/mcp.json` was
 * answering with PayStage's card on the funnel host. The origin is the funnel's own, never the
 * parent's, and `remotes` carries a non-null entry for an MCP-native crawler.
 */
export function GET(): Response {
  return NextResponse.json(mint402McpCard(), {
    status: 200,
    headers: {
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET",
      "access-control-allow-headers": "Content-Type",
    },
  });
}

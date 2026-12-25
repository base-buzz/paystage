import { NextResponse } from "next/server";

import { buildMint402McpCard } from "@/lib/mint/mcp-card";

export const dynamic = "force-static";

/**
 * `/.well-known/mcp.json` on mint402.xyz — the funnel host's own MCP card (#1260).
 *
 * Reached through the host-scoped `mintRewrite` in `next.config.ts`, in `beforeFiles` so the parent's static card
 * at `public/.well-known/mcp.json` cannot win at the filesystem step. The URL stays `/.well-known/mcp.json`; the
 * parent hosts keep the static parent card.
 */
export function GET() {
  return NextResponse.json(buildMint402McpCard(), {
    status: 200,
    headers: {
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}

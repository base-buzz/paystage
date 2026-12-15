import { NextResponse } from "next/server";

import { readHostedEndpoint } from "@/lib/hosted-registry";
import { mintedEndpointMcpCard } from "@/lib/mint/mcp-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CARD_HEADERS = {
  "cache-control": "public, max-age=300, s-maxage=300",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET",
  "access-control-allow-headers": "Content-Type",
} as const;

const ERROR_HEADERS = {
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
} as const;

/**
 * A minted endpoint's own MCP server card (#1260).
 *
 * Served at `<endpoint-url>/.well-known/mcp.json` (rewritten here by middleware) and derived from
 * the live `hosted_endpoints` row, so a mint produces a descriptor with no publish step and no
 * second copy of the endpoint's identity. `remotes[0].url` is the endpoint's own hosted URL; the
 * card never names the parent property's server.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    const message =
      lookup.reason === "not_configured"
        ? "the hosted-endpoint registry is not configured on this deployment"
        : "the hosted-endpoint registry could not be read";
    return NextResponse.json(
      { ok: false, error: lookup.reason, detail: message },
      { status: 503, headers: ERROR_HEADERS },
    );
  }
  if (!lookup.endpoint) {
    return NextResponse.json(
      { ok: false, error: "unknown_slug", detail: `no hosted endpoint is registered as ${slug}`, slug },
      { status: 404, headers: ERROR_HEADERS },
    );
  }

  const endpoint = lookup.endpoint;
  const origin = new URL(request.url).origin;
  const endpointUrl = `${origin}/api/hosted/${endpoint.slug}`;
  return NextResponse.json(
    mintedEndpointMcpCard({ slug: endpoint.slug, endpointUrl, network: endpoint.network }),
    { status: 200, headers: CARD_HEADERS },
  );
}

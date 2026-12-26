import { NextResponse } from "next/server";

import { readHostedEndpoint } from "@/lib/hosted-registry";
import { MINT402_ENVELOPE_SCHEMA_ID, MINT402_ERROR_SCHEMA_ID, mint402ErrorBody } from "@/lib/mint/contract";
import { buildMintedEndpointMcpCard } from "@/lib/mint/mcp-card";
import { suspendedEndpointResponse, takedownStateUnavailableResponse } from "@/lib/mint/hosted-suspension";
import { isActiveTakedown } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * `GET /api/hosted/<slug>/.well-known/mcp.json` — a minted endpoint's own MCP server card (#1260).
 *
 * The endpoint has no host of its own, so the card lives beside its hosted URL and names that URL in
 * `remotes`: `{ type: "streamable-http", url: <origin>/api/hosted/<slug> }`. The `name` is the endpoint's own
 * slug, never PayStage's parent server name. A suspended endpoint answers 451 like its paid URL; a registry or
 * takedown register that cannot be read answers 503 rather than an empty or suspended card.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const origin = new URL(request.url).origin;
  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    const code = lookup.reason === "not_configured" ? "registry_not_configured" : "registry_unreadable";
    const detail =
      lookup.reason === "not_configured"
        ? "the hosted-endpoint registry is not configured on this deployment"
        : "the hosted-endpoint registry could not be read";
    return NextResponse.json(mint402ErrorBody(code, detail, 503, { slug, origin }), {
      status: 503,
      headers: { ...NO_STORE, "x-mint402-schema": MINT402_ERROR_SCHEMA_ID },
    });
  }
  if (!lookup.endpoint) {
    return NextResponse.json(
      mint402ErrorBody("unknown_slug", `no hosted endpoint is registered as ${slug}`, 404, { slug, origin }),
      { status: 404, headers: { ...NO_STORE, "x-mint402-schema": MINT402_ERROR_SCHEMA_ID } },
    );
  }

  const takedown = await activeTakedownFor(lookup.endpoint.slug);
  if (!takedown.ok) return takedownStateUnavailableResponse();
  if (takedown.takedown && isActiveTakedown(takedown.takedown)) {
    return suspendedEndpointResponse(takedown.takedown);
  }

  return NextResponse.json(buildMintedEndpointMcpCard(lookup.endpoint, origin), {
    status: 200,
    headers: {
      ...NO_STORE,
      "access-control-allow-origin": "*",
      "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
    },
  });
}

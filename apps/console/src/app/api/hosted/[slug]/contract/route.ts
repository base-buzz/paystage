import { NextResponse } from "next/server";

import { readHostedEndpoint } from "@/lib/hosted-registry";
import { MINT402_ENVELOPE_SCHEMA_ID, MINT402_ERROR_SCHEMA_ID, mint402ErrorBody } from "@/lib/mint/contract";
import { buildMint402EndpointDiscovery } from "@/lib/mint/discovery";
import { readHostedHealth } from "@/lib/mint/hosted-health";
import { suspendedEndpointResponse, takedownStateUnavailableResponse } from "@/lib/mint/hosted-suspension";
import { isActiveTakedown } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * `GET /api/hosted/<slug>/contract` — every minted endpoint's own discovery document.
 *
 * Same shape for every slug: the contract descriptor, the envelope's schema id, and this endpoint's uptime and
 * last-success timestamp beside its URL, price and payee. One call tells an agent how to parse the endpoint and how
 * reliable it has been without calling the endpoint first.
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

  /**
   * #1260: this document now carries the endpoint's `remotes` entry, so it must not describe a suspended
   * endpoint either. A suspended slug answers 451 like its paid URL; an unreadable register fails closed.
   */
  const takedown = await activeTakedownFor(lookup.endpoint.slug);
  if (!takedown.ok) return takedownStateUnavailableResponse();
  if (takedown.takedown && isActiveTakedown(takedown.takedown)) {
    return suspendedEndpointResponse(takedown.takedown);
  }

  const health = await readHostedHealth();
  const document = buildMint402EndpointDiscovery({
    origin,
    endpoint: lookup.endpoint,
    health: health.ok ? (health.rows.get(lookup.endpoint.slug) ?? null) : null,
  });

  return NextResponse.json(document, {
    status: 200,
    headers: {
      ...NO_STORE,
      "access-control-allow-origin": "*",
      "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
    },
  });
}

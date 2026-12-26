import { HOSTED_NETWORK } from "@/lib/hosted-endpoints";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { handlePackPurchase } from "@/lib/mint/private-rail";
import { suspendedEndpointResponse } from "@/lib/mint/hosted-suspension";
import { isActiveTakedown } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function fail(code: string, detail: string, status: number, slug: string, origin: string): Response {
  return Response.json(
    { ok: false, error: code, detail, endpoint: slug, pack: new URL(`/api/hosted/${slug}/pack`, origin).href },
    { status, headers: NO_STORE },
  );
}

/**
 * `POST /api/hosted/<slug>/pack` — the private rail's purchase endpoint (#1287).
 *
 * On a `private_rail = blind-pack` endpoint, an unpaid POST answers the standard x402 v2 402 with the
 * `paystage-blind-pack` extension (tokens per pack, issuer name, token key, RFC 9577 TokenChallenge). A paid POST
 * carrying the x402 payment signature and N blinded token requests returns N blind signatures plus a pack receipt.
 * This is the only payment on the private rail: later calls present `Authorization: PrivateToken` and make no chain
 * call. An endpoint that did not select the rail has no pack to sell, so it answers 404 rather than inventing one.
 */
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await context.params;
  const origin = new URL(request.url).origin;

  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    return fail(lookup.reason === "not_configured" ? "registry_not_configured" : "registry_unreadable", "the hosted-endpoint registry could not be read", 503, slug, origin);
  }
  if (!lookup.endpoint) return fail("unknown_slug", `no hosted endpoint is registered as ${slug}`, 404, slug, origin);

  const endpoint = lookup.endpoint;
  const takedown = await activeTakedownFor(endpoint.slug);
  if (!takedown.ok) {
    return fail("takedown_unreadable", "the takedown register could not be read, so no pack is sold", 503, slug, origin);
  }
  if (takedown.takedown && isActiveTakedown(takedown.takedown)) {
    return suspendedEndpointResponse(takedown.takedown);
  }
  if (endpoint.network !== HOSTED_NETWORK) {
    return fail("unsupported_network", `this lane serves ${HOSTED_NETWORK} only`, 503, slug, origin);
  }
  if (endpoint.private_rail !== "blind-pack") {
    return fail(
      "private_rail_not_enabled",
      "this endpoint uses the standard x402 per-call rail; only an endpoint minted with private_rail = blind-pack sells packs",
      404,
      slug,
      origin,
    );
  }

  return handlePackPurchase(endpoint, origin, request);
}

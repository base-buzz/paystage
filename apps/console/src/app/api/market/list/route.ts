import { NextResponse } from "next/server";

import { normalizeSubmitInput } from "@/lib/marketplace";
import { submitMarketListing } from "@/lib/marketplace-submit";

export const dynamic = "force-dynamic";

/**
 * `POST /api/market/list` — a seller submits a host or paid resource URL (#1172).
 *
 * The resource is fetched once from our server and the listing is gated on the live response: a
 * readable x402 402 with a positive price, a network, and a `payTo` that resolves to a seller
 * address. On a pass the origin's three discovery files are probed and the listing is stored for
 * the directory; on a refusal nothing is listed (and a previous listing for the host is unlisted
 * with the reason). No account, no email, no payment, and no custody.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, listed: false, reason: "the body is not JSON" }, { status: 400 });
  }

  const input = normalizeSubmitInput(body);
  if (!input.ok) {
    return NextResponse.json({ ok: false, listed: false, reason: input.reason }, { status: 400 });
  }

  const result = await submitMarketListing(input.url, input.host);
  const status = result.listed ? 201 : result.gate.ok ? 503 : 422;

  return NextResponse.json(
    {
      ok: result.listed,
      listed: result.listed,
      host: result.host,
      url: input.url,
      outcome: result.outcome,
      probedAt: result.probedAt,
      status: result.status,
      payTo: result.payTo,
      network: result.network,
      priceUsdc: result.priceUsdc,
      detail: result.detail,
      challengeBytes: result.challengeBytes,
      gate: result.gate,
      discovery: result.discovery,
      listing: result.listing,
      stored: result.stored,
      directoryStored: result.directoryStored,
      reason: result.reason,
      meaning: result.meaning,
    },
    { status, headers: { "cache-control": "no-store" } },
  );
}

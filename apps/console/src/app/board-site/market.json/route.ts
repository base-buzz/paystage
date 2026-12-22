import { NextResponse } from "next/server";

import { marketplacePayload } from "@/lib/marketplace";
import { marketUnavailableReason, readMarketListings } from "@/lib/marketplace-store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * `/market.json` — the same marketplace directory `/market` renders, for agents.
 *
 * It carries the listing rule, the custody statement and `howToCall` beside the rows, so a reader
 * cannot take the listings without the sentence saying who receives the payment. An unreadable
 * directory answers 503 with the reason rather than an empty `listings: []`.
 */
export async function GET(): Promise<Response> {
  const read = await readMarketListings();
  if (!read.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "marketplace_unavailable",
        reason: read.reason,
        detail: marketUnavailableReason(read.reason),
      },
      { status: 503, headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } },
    );
  }
  return NextResponse.json(marketplacePayload(read.listings, new Date().toISOString()), {
    status: 200,
    headers: {
      "cache-control": "public, max-age=60, s-maxage=60",
      "access-control-allow-origin": "*",
    },
  });
}

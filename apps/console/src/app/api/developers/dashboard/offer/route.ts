import { NextResponse } from "next/server";

import { NO_STORE, jsonError, storeErrorResponse } from "@/lib/developer-api";
import { resolveDashboardSubject } from "@/lib/dashboard-subject";
import { offerById } from "@/lib/offers";
import { recordOfferEvent } from "@/lib/developer-store";

/**
 * Count one offer event for the account the dashboard is reading (#1635).
 *
 *   POST /api/developers/dashboard/offer  { offer_id, kind: "click" | "conversion" }
 *
 * The account comes from the same resolver the page uses, so it can only ever be the account this
 * request can already read (its key, its pasted key, or its claimed wallet session) and never one
 * named in the body. An unknown offer id is a 404: the counter table must not become a place to
 * write arbitrary strings.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: { offer_id?: unknown; kind?: unknown };
  try {
    body = (await request.json()) as { offer_id?: unknown; kind?: unknown };
  } catch {
    return jsonError("invalid_json", 400);
  }
  const offerId = typeof body.offer_id === "string" ? body.offer_id : "";
  const kind = body.kind === "click" || body.kind === "conversion" ? body.kind : null;
  if (!kind) return jsonError("invalid_kind", 400);
  const offer = offerById(offerId);
  if (!offer) return jsonError("unknown_offer", 404);

  const subject = await resolveDashboardSubject(request, null);
  if (subject.state !== "account") return jsonError("unauthorized", 401);

  // An offer belongs to the property the account was created on; counting another property's
  // offer under this account would attribute interest to the wrong surface.
  if (offer.property !== subject.account.property) {
    return NextResponse.json(
      { ok: false, error: "offer_not_on_this_property", counter: null },
      { status: 409, headers: NO_STORE },
    );
  }

  const counted = await recordOfferEvent({ offerId, accountId: subject.account.id, kind });
  if (!counted.ok) return storeErrorResponse(counted.reason);
  return NextResponse.json({ ok: true, offer_id: offerId, kind, counter: counted.value }, { headers: NO_STORE });
}

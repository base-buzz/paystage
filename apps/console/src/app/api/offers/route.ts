import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireMember } from "@/lib/developer-api";
import { isDeveloperProperty } from "@/lib/developer-program";
import {
  OFFERS_RECORD,
  OFFER_EVENTS_TABLE,
  buildOfferEvent,
  countOfferEvents,
  offersForProperty,
  type OfferCounts,
  type OfferProperty,
  type OffersRecord,
} from "@/lib/offers";
import { insertRow, isSupabaseConfigured, selectRowsStrict } from "@/lib/supabase";

/**
 * Property offers (#1635) — the reader and the click/conversion writer.
 *
 *   GET  /api/offers?property=paystage.xyz
 *        A key-holder's dashboard reads the property's offers. The caller is either a live SIWE
 *        member session or `Authorization: Bearer psk_…` (a #1171 app key, or a #1631 account key).
 *        A key sees its own property's offers only. Counts come from public.offer_events; if that
 *        table is not configured the offers still render and countsState says so instead of zero.
 *
 *   POST /api/offers  { offerId, kind: "click" | "conversion", property? }
 *        Record one click or one conversion against a recorded offer, in public.offer_events —
 *        never in public.events, so an offer can never enter a market number.
 *
 * The offers themselves are the read-only mirror of docs/state/offers.json (offers.generated.json).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface DeveloperKeyRow {
  id: string;
  property: string;
  key_hash: string;
  revoked_at: string | null;
}

type Viewer =
  | { ok: true; property: OfferProperty | null; keyPrefix: string | null; via: "key" | "session" }
  | { ok: false; response: NextResponse };

function bearerKey(header: string | null): { state: "absent" } | { state: "malformed" } | { state: "present"; key: string } {
  if (!header) return { state: "absent" };
  const match = /^Bearer\s+(psk_[0-9a-f]{48})$/i.exec(header.trim());
  if (!match) return { state: "malformed" };
  return { state: "present", key: match[1]! };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function keyViewer(key: string): Promise<Viewer> {
  const hash = await sha256Hex(key);
  const query = `select=id,property,key_hash,revoked_at&key_hash=eq.${encodeURIComponent(hash)}&limit=1`;
  const apps = await selectRowsStrict<DeveloperKeyRow>("developer_apps", query);
  if (apps.ok && apps.rows.length > 0) {
    const row = apps.rows[0]!;
    if (row.revoked_at) return { ok: false, response: jsonError("revoked_api_key", 401) };
    if (!isDeveloperProperty(row.property)) return { ok: false, response: jsonError("invalid_property", 400) };
    return { ok: true, property: row.property, keyPrefix: key.slice(0, 12), via: "key" };
  }
  // #1631's account table is the forward path; the #1171 app table stays readable for older keys.
  const accounts = await selectRowsStrict<DeveloperKeyRow>("developer_accounts", query);
  if (accounts.ok && accounts.rows.length > 0) {
    const row = accounts.rows[0]!;
    if (row.revoked_at) return { ok: false, response: jsonError("revoked_api_key", 401) };
    if (!isDeveloperProperty(row.property)) return { ok: false, response: jsonError("invalid_property", 400) };
    return { ok: true, property: row.property, keyPrefix: key.slice(0, 12), via: "key" };
  }
  if (!apps.ok && !accounts.ok) return { ok: false, response: jsonError("store_unavailable", 503) };
  return { ok: false, response: jsonError("invalid_api_key", 401) };
}

async function authorize(request: Request): Promise<Viewer> {
  const bearer = bearerKey(request.headers.get("authorization"));
  if (bearer.state === "malformed") return { ok: false, response: jsonError("invalid_api_key", 401) };
  if (bearer.state === "present") return keyViewer(bearer.key);

  const member = await requireMember(request);
  if (!member.ok) return { ok: false, response: member.response };
  return { ok: true, property: null, keyPrefix: null, via: "session" };
}

type CountRead = { ok: true; rows: OfferCounts[] } | { ok: false; reason: string };

async function readCounts(property: OfferProperty, record: OffersRecord = OFFERS_RECORD): Promise<CountRead> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<{ offer_id: string; property: string; kind: string }>(
    OFFER_EVENTS_TABLE,
    `select=offer_id,property,kind&property=eq.${encodeURIComponent(property)}&order=occurred_at.desc&limit=5000`,
  );
  if (!res.ok) return { ok: false, reason: res.reason };
  return { ok: true, rows: countOfferEvents(record, res.rows).filter((row) => row.property === property) };
}

export async function GET(request: Request) {
  const viewer = await authorize(request);
  if (!viewer.ok) return viewer.response;

  const requested = new URL(request.url).searchParams.get("property");
  let property: OfferProperty;
  if (viewer.property) {
    if (requested !== null && requested !== viewer.property) return jsonError("property_not_on_key", 403);
    property = viewer.property;
  } else {
    const candidate = requested ?? "paystage.xyz";
    if (!isDeveloperProperty(candidate)) return jsonError("invalid_property", 400);
    property = candidate;
  }

  const offers = offersForProperty(property);
  const counts = await readCounts(property);
  const countsState = counts.ok
    ? "measured"
    : counts.reason === "not_configured" || counts.reason === "no_service_key"
      ? "not_configured"
      : "unavailable";
  return NextResponse.json(
    {
      property,
      offers,
      counts: counts.ok ? counts.rows : null,
      countsState,
      ledger: "offer",
      marketNumberAffected: false,
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const viewer = await authorize(request);
  if (!viewer.ok) return viewer.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid_json", 400);
  }
  const input = (body ?? {}) as Record<string, unknown>;
  const offer = OFFERS_RECORD.offers.find((entry) => entry.id === input.offerId);
  if (!offer) {
    return NextResponse.json(
      { error: "unknown_offer", problems: [`unknown offer ${JSON.stringify(input.offerId)}`] },
      { status: 400, headers: NO_STORE },
    );
  }
  if (viewer.property && viewer.property !== offer.property) return jsonError("property_not_on_key", 403);

  const built = buildOfferEvent(
    {
      offerId: offer.id,
      kind: input.kind,
      property: input.property === undefined ? offer.property : input.property,
      at: input.at,
    },
    OFFERS_RECORD,
  );
  if (!built.ok) {
    return NextResponse.json({ error: "invalid_offer_event", problems: built.problems }, { status: 400, headers: NO_STORE });
  }
  if (!isSupabaseConfigured()) return jsonError("store_unavailable", 503);

  const saved = await insertRow<{ id?: number }>(OFFER_EVENTS_TABLE, {
    offer_id: built.event.offerId,
    property: built.event.property,
    kind: built.event.kind,
    occurred_at: built.event.at,
    key_prefix: viewer.keyPrefix,
    session_account: viewer.via === "session",
  });
  if (!saved.ok) {
    const status = saved.reason === "conflict" ? 409 : saved.reason === "forbidden" ? 403 : 503;
    return jsonError(saved.reason, status);
  }
  return NextResponse.json({ ok: true, event: { ...built.event } }, { status: 201, headers: NO_STORE });
}

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
  configured: true,
  members: [] as Array<{ address: string; created_at: string }>,
  apps: [] as Array<{ id: string; property: string; key_hash: string; revoked_at: string | null }>,
  events: [] as Array<{ id?: number; offer_id: string; property: string; kind: string; occurred_at: string; key_prefix: string | null; session_account: boolean }>,
}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(),
  selectRowsStrict: vi.fn(),
  upsertRow: vi.fn(),
  insertRow: vi.fn(),
  updateRows: vi.fn(),
}));
vi.mock("@/lib/supabase", () => supa);

import {
  OFFERS_RECORD,
  OFFER_PROPERTIES,
  OFFER_EVENTS_TABLE,
  buildOfferEvent,
  countOfferEvents,
  formatOfferPrice,
  marketNumberUnchanged,
  offersForProperty,
  placementProblems,
  validateOfferEvent,
  validateOffersRecord,
  type OfferPlacement,
  type OffersRecord,
} from "@/lib/offers";
import { OfferPanel } from "@/components/offers/OfferPanel";
import { GET as offersGet, POST as offersPost } from "@/app/api/offers/route";
import DeveloperOffersPage from "@/app/developers/offers/page";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";

/**
 * Property offers (#1635): an offer states what is exchanged and its price/free, a featured seller
 * needs a recorded featured_slot offer, an offer never changes the market number, and a click or
 * conversion is counted per offer.
 */

const SECRET = "offers-test-secret";
const ALICE = "0x1111111111111111111111111111111111111111";
const KEY = `psk_${"a".repeat(48)}`;
const KEY_HASH = createHash("sha256").update(KEY).digest("hex");

function parseEq(query: string, name: string): string | undefined {
  const match = new RegExp(`${name}=eq\\.([^&]+)`).exec(query);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

beforeEach(() => {
  db.configured = true;
  db.members = [{ address: ALICE, created_at: "2026-12-18T00:00:00.000Z" }];
  db.apps = [{ id: "a".repeat(24), property: "402board.com", key_hash: KEY_HASH, revoked_at: null }];
  db.events = [];
  supa.isSupabaseConfigured.mockImplementation(() => db.configured);
  supa.selectRowsStrict.mockImplementation(async (table: string, query: string) => {
    if (table === "developer_members") {
      const address = parseEq(query, "address");
      return { ok: true, rows: db.members.filter((row) => row.address === address) };
    }
    if (table === "developer_apps") {
      const hash = parseEq(query, "key_hash");
      return { ok: true, rows: db.apps.filter((row) => row.key_hash === hash).map((row) => ({ ...row })) };
    }
    if (table === "developer_accounts") return { ok: true, rows: [] };
    if (table === OFFER_EVENTS_TABLE) {
      const property = parseEq(query, "property");
      return {
        ok: true,
        rows: db.events
          .filter((row) => property === undefined || row.property === property)
          .map((row) => ({ offer_id: row.offer_id, property: row.property, kind: row.kind })),
      };
    }
    return { ok: false, reason: "unreachable" };
  });
  supa.insertRow.mockImplementation(async (table: string, row: Record<string, unknown>) => {
    if (table !== OFFER_EVENTS_TABLE) return { ok: false, reason: "unreachable" };
    const saved = { ...(row as (typeof db.events)[number]), id: db.events.length + 1 };
    db.events.push(saved);
    return { ok: true, row: { ...saved } };
  });
  supa.updateRows.mockResolvedValue({ ok: false, reason: "unreachable" });
  supa.upsertRow.mockResolvedValue(null);
  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.OFFERS_FIXTURES;
});

function request(path: string, options: { method?: string; cookie?: string; key?: string; body?: unknown } = {}): Request {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${options.cookie}`;
  if (options.key) headers.authorization = `Bearer ${options.key}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://paystage.xyz${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

const featuredRecord = (placement: OfferPlacement, featuredSeller: string): OffersRecord => ({
  ...OFFERS_RECORD,
  placements: [placement],
  featured: { ...OFFERS_RECORD.featured, [placement.property]: featuredSeller },
});

describe("offers record", () => {
  it("passes its own guard and carries the six properties, plans, upgrades, a featured slot and a free offer", () => {
    expect(validateOffersRecord(OFFERS_RECORD)).toEqual([]);
    expect(OFFERS_RECORD.ledger).toBe("offer");
    expect(OFFERS_RECORD.market_number.ledger).toBe("market");
    expect(OFFERS_RECORD.market_number.unchanged_by_offers).toBe(true);
    expect(OFFERS_RECORD.market_number.line_at).toBe("2026-12-20");
    for (const property of OFFER_PROPERTIES) {
      expect(offersForProperty(property)).not.toHaveLength(0);
    }
    expect(offersForProperty("sift402.com")).toEqual([]);
    const offers = OFFERS_RECORD.offers;
    expect(offers.some((offer) => offer.kind === "featured_slot")).toBe(true);
    expect(offers.some((offer) => offer.kind === "upgrade")).toBe(true);
    expect(offers.some((offer) => offer.free === true && offer.price === null && offer.priceLabel === "Free")).toBe(true);
    for (const offer of offers) {
      expect(offer.gives.length).toBeGreaterThan(0);
      expect(offer.asks.length).toBeGreaterThan(0);
      expect(offer.audience.length).toBeGreaterThan(0);
      expect(offer.label).toMatch(/^Offer\b/);
      expect(offer.disclosure).toMatch(/not editorial/i);
      expect(offer.disclosure).toMatch(/not part of the market number/i);
      expect(offer.priceLabel).toBe(formatOfferPrice(offer));
    }
    const featured = offers.find((offer) => offer.id === "402board-featured-slot")!;
    expect(featured.label).toBe("Offer — paid placement");
    expect(featured.priceLabel).toBe("$250 USDC / week");
    expect(offersForProperty("paystage.xyz").map((offer) => offer.id)).toContain("paystage-free-key");
  });

  it("refuses an offer that drops its exchange, price/free or label", () => {
    for (const mutate of [
      (record: OffersRecord) => { record.offers[0]!.gives = ""; },
      (record: OffersRecord) => { record.offers[0]!.asks = ""; },
      (record: OffersRecord) => { record.offers[0]!.priceLabel = "$1 USDC / month"; },
      (record: OffersRecord) => { record.offers.find((offer) => offer.id === "402board-featured-slot")!.label = "Editorial pick"; },
    ]) {
      const bad = JSON.parse(JSON.stringify(OFFERS_RECORD)) as OffersRecord;
      mutate(bad);
      expect(validateOffersRecord(bad).length).toBeGreaterThan(0);
    }
  });
});

describe("offers never change the market number", () => {
  it("returns the market line unchanged and keeps the offer ledger separate", () => {
    const market = { at: "2026-12-20", providers: 6081, transfers7d: 2844991, income7dCounted: 998016, ledger: "market" };
    const before = JSON.stringify(market);
    const result = marketNumberUnchanged(market, OFFERS_RECORD);
    expect(result.unchanged).toBe(true);
    expect(result.market).toEqual(market);
    expect(JSON.stringify(market)).toBe(before);
    expect(result.market).not.toHaveProperty("offers");
    expect(result.offerLedger).toEqual({ ledger: "offer", offers: OFFERS_RECORD.offers.length });
    expect(() => marketNumberUnchanged(market, { ...OFFERS_RECORD, ledger: "market" as "offer" })).toThrow();
  });

  it("does not write offer events to the market events table", async () => {
    const res = await offersPost(request("/api/offers", { method: "POST", key: KEY, body: { offerId: "402board-featured-slot", kind: "click" } }));
    expect(res.status).toBe(201);
    expect(db.events).toHaveLength(1);
    expect(supa.insertRow).toHaveBeenCalledWith(OFFER_EVENTS_TABLE, expect.objectContaining({ offer_id: "402board-featured-slot", kind: "click" }));
    expect(supa.insertRow).not.toHaveBeenCalledWith("events", expect.anything());
  });
});

describe("a seller can be featured only through a recorded offer", () => {
  const validPlacement: OfferPlacement = {
    property: "402board.com",
    seller: "api.example.com",
    offerId: "402board-featured-slot",
    recordedAt: "2026-12-18",
    paidAt: "2026-12-18T00:00:00Z",
    startsAt: "2026-12-18T00:00:00Z",
    endsAt: "2026-12-25T00:00:00Z",
    paidUsdc: 250,
  };

  it("accepts a placement that references a recorded featured_slot offer on the same property and covers its price", () => {
    expect(placementProblems(validPlacement)).toEqual([]);
    expect(validateOffersRecord(featuredRecord(validPlacement, validPlacement.seller))).toEqual([]);
  });

  it("refuses a featured seller with no recorded offer, a plan offer, another property's offer and underpayment", () => {
    expect(validateOffersRecord({ ...OFFERS_RECORD, featured: { "402board.com": "unpaid.example" } }).join(" ")).toMatch(/recorded featured_slot offer/);
    expect(placementProblems({ ...validPlacement, offerId: "missing-offer" }).join(" ")).toMatch(/recorded featured_slot offer/);
    expect(placementProblems({ ...validPlacement, offerId: "402board-keyed-feed" }).join(" ")).toMatch(/not featured_slot/);
    expect(placementProblems({ ...validPlacement, property: "paystage.xyz", offerId: "402board-featured-slot" }).join(" ")).toMatch(/not paystage.xyz/);
    expect(placementProblems({ ...validPlacement, paidUsdc: 100 }).join(" ")).toMatch(/does not cover the recorded offer price/);
  });
});

describe("clicks and conversions are counted per offer", () => {
  it("validates an event against the recorded offers and counts clicks and conversions separately", () => {
    expect(validateOfferEvent({ offerId: "402board-featured-slot", property: "402board.com", kind: "click" })).toEqual([]);
    expect(validateOfferEvent({ offerId: "402board-featured-slot", property: "402board.com", kind: "conversion" })).toEqual([]);
    expect(validateOfferEvent({ offerId: "no-such-offer", kind: "click" }).join(" ")).toMatch(/unknown offer id/);
    expect(validateOfferEvent({ offerId: "402board-featured-slot", property: "paystage.xyz", kind: "click" }).join(" ")).toMatch(/does not match/);
    expect(validateOfferEvent({ offerId: "402board-featured-slot", kind: "view" }).join(" ")).toMatch(/must be one of click, conversion/);
    expect(buildOfferEvent({ offerId: "402board-featured-slot", kind: "conversion", at: "2026-12-18T10:00:00Z" })).toMatchObject({
      ok: true,
      event: { offerId: "402board-featured-slot", property: "402board.com", kind: "conversion" },
    });

    const counts = countOfferEvents(OFFERS_RECORD, [
      { offer_id: "402board-featured-slot", property: "402board.com", kind: "click" },
      { offer_id: "402board-featured-slot", property: "402board.com", kind: "click" },
      { offerId: "402board-featured-slot", property: "402board.com", kind: "conversion" },
      { offerId: "paystage-free-key", property: "paystage.xyz", kind: "click" },
      { offerId: "unknown-offer", property: "402board.com", kind: "conversion" },
    ]);
    expect(counts.find((row) => row.offerId === "402board-featured-slot")).toMatchObject({ clicks: 2, conversions: 1 });
    expect(counts.find((row) => row.offerId === "paystage-free-key")).toMatchObject({ clicks: 1, conversions: 0 });
    expect(counts).toHaveLength(OFFERS_RECORD.offers.length);
  });

  it("GET and POST /api/offers gate on a key or session, count clicks/conversions and stay on the key's property", async () => {
    const unauth = await offersGet(request("/api/offers?property=402board.com"));
    expect(unauth.status).toBe(401);

    const keyed = await offersGet(request("/api/offers?property=402board.com", { key: KEY }));
    expect(keyed.status).toBe(200);
    const keyedBody = (await keyed.json()) as Record<string, unknown>;
    expect(keyedBody.property).toBe("402board.com");
    expect(keyedBody.ledger).toBe("offer");
    expect(keyedBody.marketNumberAffected).toBe(false);
    expect((keyedBody.offers as Array<{ id: string }>).map((offer) => offer.id)).toContain("402board-featured-slot");
    expect((keyedBody.offers as Array<{ id: string }>).map((offer) => offer.id)).not.toContain("paystage-free-key");
    expect(keyedBody.countsState).toBe("measured");

    const otherProperty = await offersGet(request("/api/offers?property=paystage.xyz", { key: KEY }));
    expect(otherProperty.status).toBe(403);

    const click = await offersPost(
      request("/api/offers", { method: "POST", key: KEY, body: { offerId: "402board-featured-slot", kind: "click" } }),
    );
    expect(click.status).toBe(201);
    const conversion = await offersPost(
      request("/api/offers", { method: "POST", key: KEY, body: { offerId: "402board-featured-slot", kind: "conversion" } }),
    );
    expect(conversion.status).toBe(201);
    expect(db.events[0]).toMatchObject({ offer_id: "402board-featured-slot", property: "402board.com", kind: "click", key_prefix: "psk_aaaaaaaa" });

    const after = await offersGet(request("/api/offers?property=402board.com", { key: KEY }));
    const afterBody = (await after.json()) as { counts: Array<{ offerId: string; clicks: number; conversions: number }> };
    expect(afterBody.counts.find((row) => row.offerId === "402board-featured-slot")).toMatchObject({ clicks: 1, conversions: 1 });

    const unknown = await offersPost(request("/api/offers", { method: "POST", key: KEY, body: { offerId: "no-such-offer", kind: "click" } }));
    expect(unknown.status).toBe(400);
    const badKind = await offersPost(request("/api/offers", { method: "POST", key: KEY, body: { offerId: "402board-featured-slot", kind: "view" } }));
    expect(badKind.status).toBe(400);
    const wrongPropertyPost = await offersPost(
      request("/api/offers", { method: "POST", key: KEY, body: { offerId: "paystage-free-key", kind: "click" } }),
    );
    expect(wrongPropertyPost.status).toBe(403);

    db.apps[0]!.revoked_at = "2026-12-18T10:00:00.000Z";
    const revoked = await offersGet(request("/api/offers?property=402board.com", { key: KEY }));
    expect(revoked.status).toBe(401);

    const cookie = await seal(ALICE, 3600);
    db.apps[0]!.revoked_at = null;
    const member = await offersGet(request("/api/offers?property=paystage.xyz", { cookie }));
    expect(member.status).toBe(200);
    const memberBody = (await member.json()) as { offers: Array<{ id: string }> };
    expect(memberBody.offers.map((offer) => offer.id)).toContain("paystage-free-key");
  });
});

describe("OfferPanel renders every offer labelled with its exchange and price/free", () => {
  it("renders the property's offers with label, gives, asks, price, audience, disclosure and counts", () => {
    const offers = offersForProperty("402board.com");
    const html = renderToStaticMarkup(
      createElement(OfferPanel, {
        property: "402board.com",
        offers,
        counts: [{ offerId: "402board-featured-slot", property: "402board.com", clicks: 2, conversions: 1 }],
        countsState: "measured",
        tracking: false,
      }),
    );
    expect(html).toContain('data-ledger="offer"');
    expect(html).toContain('data-offer-id="402board-featured-slot"');
    expect(html).toContain("Offer — paid placement");
    expect(html).toContain("$250 USDC / week");
    expect(html).toContain("You get");
    expect(html).toContain("You give");
    expect(html).toContain("Who it is for");
    expect(html).toContain("A labelled featured slot on 402board for 7 days");
    expect(html).toContain("250 USDC per week");
    expect(html).toContain("not editorial");
    expect(html).toContain("not part of the market number");
    expect(html).toContain("2 clicks · 1 conversion");
    expect(html).toContain("Offer — free");
    expect(html).toContain("Free");
  });

  it("says counts are unavailable when the offer_events store is not configured, never zero", () => {
    const html = renderToStaticMarkup(
      createElement(OfferPanel, {
        property: "paystage.xyz",
        offers: offersForProperty("paystage.xyz"),
        counts: null,
        countsState: "not_configured",
        tracking: false,
      }),
    );
    expect(html).toContain("Offer counts are unavailable");
    expect(html).toContain("Counts unavailable");
    expect(html).not.toContain("0 clicks");
  });

  it("renders the per-property offers dashboard for a signed-in holder in fixture mode", async () => {
    process.env.OFFERS_FIXTURES = "1";
    const page = await DeveloperOffersPage({ searchParams: Promise.resolve({ property: "402board.com" }) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("Offers for 402board.com");
    expect(html).toContain("data-offer-panel");
    expect(html).toContain("402board-featured-slot");
    expect(html).toContain("Offer — paid placement");
    expect(html).not.toContain('data-offer-id="paystage-free-key"');
    expect(html).toContain("never part of a market number");
  });
});

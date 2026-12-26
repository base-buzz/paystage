import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { OfferPanel } from "@/components/offers/OfferPanel";
import { isDeveloperProperty } from "@/lib/developer-program";
import { getMembership } from "@/lib/developer-store";
import {
  OFFERS_RECORD,
  OFFER_EVENTS_TABLE,
  OFFER_PROPERTIES,
  countOfferEvents,
  offersForProperty,
  type OfferCounts,
  type OfferProperty,
} from "@/lib/offers";
import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";
import { isSupabaseConfigured, selectRowsStrict } from "@/lib/supabase";

import "./offers.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Property offers",
  description:
    "The property's offers for a key-holder: what is exchanged, the price or free, and who each offer is for. Labelled offers — never editorial and never part of a market number.",
  robots: { index: false, follow: false, nocache: true },
};

type PageProps = {
  searchParams: Promise<{ property?: string | string[] }>;
};

const FIXTURE_ADDRESS = "0x1111111111111111111111111111111111111111";
const FIXTURE_COUNTS: OfferCounts[] = [
  { offerId: "paystage-free-key", property: "paystage.xyz", clicks: 2, conversions: 1 },
  { offerId: "paystage-allowance-upgrade", property: "paystage.xyz", clicks: 1, conversions: 0 },
  { offerId: "paystage-usage-export", property: "paystage.xyz", clicks: 0, conversions: 0 },
];

async function sessionAddress(): Promise<string | null> {
  try {
    const store = await cookies();
    const token = store.get(SIWE_SESSION_COOKIE)?.value;
    if (!token) return null;
    const opened = await open(token);
    if (!opened) return null;
    const address = opened.payload.trim().toLowerCase();
    return /^0x[0-9a-f]{40}$/.test(address) ? address : null;
  } catch {
    return null;
  }
}

type CountsRead = { state: "measured" | "not_configured" | "unavailable"; counts: OfferCounts[] | null };

async function loadCounts(property: OfferProperty, fixtures: boolean): Promise<CountsRead> {
  if (fixtures) return { state: "measured", counts: FIXTURE_COUNTS.filter((row) => row.property === property) };
  if (!isSupabaseConfigured()) return { state: "not_configured", counts: null };
  const res = await selectRowsStrict<{ offer_id: string; property: string; kind: string }>(
    OFFER_EVENTS_TABLE,
    `select=offer_id,property,kind&property=eq.${encodeURIComponent(property)}&order=occurred_at.desc&limit=5000`,
  );
  if (!res.ok) return { state: "unavailable", counts: null };
  return {
    state: "measured",
    counts: countOfferEvents(OFFERS_RECORD, res.rows).filter((row) => row.property === property),
  };
}

function propertyFrom(value: string | string[] | undefined): OfferProperty {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate && isDeveloperProperty(candidate) ? candidate : "paystage.xyz";
}

/**
 * A property's offers dashboard (#1635), behind a key-holder session.
 *
 * Membership is checked against the server-side row, as on /developers/apps. The panel shows that
 * property's offers with what is exchanged, the price or free, who it is for and a disclosure;
 * clicks and conversions are counted per offer in public.offer_events.
 */
export default async function DeveloperOffersPage({ searchParams }: PageProps) {
  const fixtures = process.env.DEVELOPER_FIXTURES === "1" || process.env.OFFERS_FIXTURES === "1";
  const property = propertyFrom((await searchParams).property);

  let address: string | null = null;
  let isMember = false;
  let storage: "ok" | "not_configured" | "unavailable" = "ok";

  if (fixtures) {
    address = FIXTURE_ADDRESS;
    isMember = true;
  } else {
    address = await sessionAddress();
    if (address) {
      const membership = await getMembership(address);
      if (!membership.ok) storage = membership.reason === "not_configured" ? "not_configured" : "unavailable";
      else if (membership.value) isMember = true;
    }
  }

  const counts = await loadCounts(property, fixtures);
  const offers = offersForProperty(property, OFFERS_RECORD);

  return (
    <section className="offers-shell" aria-label="Property offers">
      <p className="offers-eyebrow">Property offers · key-holder dashboard</p>
      <h1 className="offers-title">Offers for {property}</h1>
      <p className="offers-lead">
        Each offer states what is exchanged and its price, or that it is free. Paid placement is labelled, never
        editorial and never part of a market number; clicks and conversions are counted per offer.
      </p>

      <nav className="offers-property-nav" aria-label="Properties">
        {OFFER_PROPERTIES.map((domain) => (
          <Link
            key={domain}
            href={`/developers/offers?property=${encodeURIComponent(domain)}`}
            aria-current={domain === property ? "page" : undefined}
          >
            {domain}
          </Link>
        ))}
      </nav>

      {isMember ? (
        <OfferPanel
          key={property}
          property={property}
          offers={offers}
          counts={counts.counts}
          countsState={counts.state}
          tracking={!fixtures}
        />
      ) : (
        <div className="dev-card" style={{ marginTop: 20 }}>
          <h2>Your key or wallet session is needed to see this dashboard.</h2>
          <p>
            A property&apos;s offers are shown to its key-holders. Create or claim a key on the developer program, then
            come back to this page.
          </p>
          {storage !== "ok" ? (
            <p className="dev-note">
              {storage === "not_configured"
                ? "The membership store is not configured on this deployment yet."
                : "The membership store could not be reached right now."}
            </p>
          ) : null}
          <div className="dev-actions">
            <Link className="dev-btn dev-btn-primary" href="/developers">
              Open the developer program
            </Link>
            <Link className="dev-btn" href="/developers/apps">
              Manage apps and keys
            </Link>
          </div>
        </div>
      )}

      <p className="dev-note" style={{ marginTop: 22 }}>
        {address ? `Signed in as ${address}. ` : ""}
        Offers are recorded in <code className="dev-mono">docs/state/offers.json</code>; clicks and conversions live in{" "}
        <code className="dev-mono">public.offer_events</code>, never in a market number.
      </p>
    </section>
  );
}

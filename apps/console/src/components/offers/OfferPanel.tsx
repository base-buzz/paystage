"use client";

import { useState } from "react";
import Link from "next/link";

import type { OfferCounts, OfferProperty, PropertyOffer } from "@/lib/offers";

/**
 * The property offer panel (#1635).
 *
 * Mounted in a property's key-holder dashboard. Every card is labelled as an offer, states what is
 * exchanged and its price (or that it is free), says who it is for, and carries a disclosure that
 * says what it is — paid placement is never editorial and no offer is part of a market number.
 *
 * A click on the CTA records a `click`; taking the offer records a `conversion`. Both are counted
 * per offer in public.offer_events through /api/offers.
 */

export interface OfferPanelProps {
  property: OfferProperty;
  offers: PropertyOffer[];
  counts: OfferCounts[] | null;
  countsState: "measured" | "not_configured" | "unavailable";
  /** False when the panel is rendered from the fixture (no writes are attempted). */
  tracking?: boolean;
}

function countText(counts: OfferCounts | null): string {
  if (!counts) return "Counts unavailable";
  const clickWord = counts.clicks === 1 ? "click" : "clicks";
  const conversionWord = counts.conversions === 1 ? "conversion" : "conversions";
  return `${counts.clicks} ${clickWord} · ${counts.conversions} ${conversionWord}`;
}

async function postOfferEvent(offer: PropertyOffer, kind: "click" | "conversion", keepalive = false): Promise<boolean> {
  const payload: { offerId: string; property: string; kind: "click" | "conversion" } =
    kind === "click"
      ? { offerId: offer.id, property: offer.property, kind: "click" }
      : { offerId: offer.id, property: offer.property, kind: "conversion" };
  try {
    const res = await fetch("/api/offers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      keepalive,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function OfferPanel({ property, offers, counts, countsState, tracking = true }: OfferPanelProps) {
  const [rows, setRows] = useState<OfferCounts[]>(() => counts ?? []);
  const [notice, setNotice] = useState<string | null>(null);

  const rowFor = (offerId: string): OfferCounts | null => rows.find((row) => row.offerId === offerId) ?? null;

  const onCtaClick = (offer: PropertyOffer) => {
    if (!tracking) return;
    // The navigation is not blocked; the click is beaconed to the same-origin route.
    void postOfferEvent(offer, "click", true);
  };

  const onTake = async (offer: PropertyOffer) => {
    if (!tracking) {
      setNotice("Preview fixture — no conversion is recorded from this panel.");
      return;
    }
    const ok = await postOfferEvent(offer, "conversion");
    if (!ok) {
      setNotice(`Could not record the conversion for ${offer.title}.`);
      return;
    }
    setRows((current) => {
      const existing = current.find((row) => row.offerId === offer.id);
      if (existing) {
        return current.map((row) => (row.offerId === offer.id ? { ...row, conversions: row.conversions + 1 } : row));
      }
      return [...current, { offerId: offer.id, property: offer.property, clicks: 0, conversions: 1 }];
    });
    setNotice(`Recorded a conversion for ${offer.title}.`);
  };

  return (
    <section className="offers-panel" data-offer-panel data-ledger="offer" data-offers-property={property} aria-labelledby="offers-heading">
      <div className="offers-panel-head">
        <div>
          <p className="offers-eyebrow">Offers</p>
          <h2 className="offers-property-domain" id="offers-heading">
            {property} offers
          </h2>
        </div>
        <span className="offers-property-count">
          {offers.length} offer{offers.length === 1 ? "" : "s"} · labelled offers, not market figures
        </span>
      </div>
      {countsState !== "measured" ? (
        <p className="offers-fixture-note" role="status">
          {countsState === "not_configured"
            ? "Offer counts are unavailable because the offer_events table is not configured; offers are still shown."
            : "Offer counts could not be read right now; offers are still shown."}
        </p>
      ) : null}
      {notice ? (
        <p className="offers-fixture-note" role="status" data-offer-notice>
          {notice}
        </p>
      ) : null}
      <div className="offers-grid">
        {offers.map((offer) => {
          const row = rowFor(offer.id) ?? {
            offerId: offer.id,
            property: offer.property,
            clicks: 0,
            conversions: 0,
          };
          return (
            <article
              key={offer.id}
              className={`offer-card offer-kind-${offer.kind}${offer.free ? " offer-free" : " offer-paid"}`}
              data-offer-id={offer.id}
              data-offer-kind={offer.kind}
              data-ledger="offer"
            >
              <div className="offer-card-head">
                <span className="offer-badge">{offer.label}</span>
                <span className="offer-price">{offer.priceLabel}</span>
              </div>
              <h3 className="offer-title">{offer.title}</h3>
              <dl className="offer-exchange">
                <div>
                  <dt>You get</dt>
                  <dd>{offer.gives}</dd>
                </div>
                <div>
                  <dt>You give</dt>
                  <dd>{offer.asks}</dd>
                </div>
                <div>
                  <dt>Who it is for</dt>
                  <dd>{offer.audience}</dd>
                </div>
              </dl>
              <p className="offer-disclosure">{offer.disclosure}</p>
              <div className="offer-card-foot">
                <Link
                  className="offer-cta"
                  href={offer.cta.href}
                  data-offer-cta
                  data-offer-id={offer.id}
                  onClick={() => onCtaClick(offer)}
                >
                  {offer.cta.label}
                </Link>
                <button
                  type="button"
                  className="offer-take"
                  data-offer-take
                  data-offer-id={offer.id}
                  onClick={() => void onTake(offer)}
                >
                  Take this offer
                </button>
                <span className="offer-counts" data-offer-counts data-offer-id={offer.id}>
                  {countText(countsState === "measured" ? row : null)}
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

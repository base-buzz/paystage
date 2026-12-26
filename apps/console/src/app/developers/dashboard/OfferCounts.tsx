"use client";

import { useState } from "react";

/** The counts the server read for one offer, before this browser touched it. */
export interface OfferCountsProp {
  clicks: number;
  conversions: number;
}

/**
 * An offer's click and conversion counters (#1635).
 *
 * Two buttons, two counts, never one rate:
 *   - **Read the offer** counts a click and then follows the link;
 *   - **I took this offer** counts a conversion.
 *
 * A failed write leaves the count unchanged and says so: a counter that silently stays put is
 * indistinguishable from one that was never clicked.
 */
export function OfferCounts({
  offerId,
  initial,
  readHref,
}: {
  offerId: string;
  initial: OfferCountsProp;
  readHref: string | null;
}) {
  const [counts, setCounts] = useState(initial);
  const [busy, setBusy] = useState<"click" | "conversion" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function count(kind: "click" | "conversion") {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch("/api/developers/dashboard/offer", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offer_id: offerId, kind }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        counter?: OfferCountsProp | null;
        error?: string;
      };
      if (res.ok && data.ok && data.counter) {
        setCounts(data.counter);
        if (kind === "click" && readHref) window.open(readHref, "_blank", "noopener,noreferrer");
        return;
      }
      setError(
        data.error === "offer_not_on_this_property"
          ? "This offer belongs to another property, so it was not counted here."
          : "The count could not be saved. Nothing changed; try again.",
      );
    } catch {
      setError("The request failed before it reached the server. Nothing was counted.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="dash-offer-counts" data-offer-counts={offerId}>
      <span className="dash-muted" data-offer-clicks={counts.clicks}>
        clicks <strong>{counts.clicks}</strong>
      </span>
      <span className="dash-muted" data-offer-conversions={counts.conversions}>
        conversions <strong>{counts.conversions}</strong>
      </span>
      <div className="dash-actions">
        <button
          type="button"
          className="dev-btn dev-btn-sm"
          onClick={() => count("click")}
          disabled={busy !== null}
        >
          {busy === "click" ? "Counting…" : "Read the offer"}
        </button>
        {readHref ? (
          <a className="dev-btn dev-btn-sm" href={readHref} rel="noreferrer noopener" target="_blank">
            Open
          </a>
        ) : null}
        <button
          type="button"
          className="dev-btn dev-btn-sm"
          onClick={() => count("conversion")}
          disabled={busy !== null}
        >
          {busy === "conversion" ? "Counting…" : "I took this offer"}
        </button>
      </div>
      {error ? (
        <p className="dev-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

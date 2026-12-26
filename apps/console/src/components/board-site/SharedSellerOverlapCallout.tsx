import {
  SHARED_SELLER_OVERLAP,
  SHARED_SELLER_OVERLAP_LABELS,
  assertSharedSellerOverlapTraceable,
} from "@/lib/shared-payee-overlap";

/**
 * #1949 / R807 — the shared seller row (0x480cd4) and its overlap with 0x3574, labelled beside
 * the cross-seller payer-overlap table that already lists the shared payee's host grouping.
 *
 * The copy is read from the dated R807 record: the 6 senders paying both payees are multi-seller
 * x402scan buyers (unique_sellers 24–352), only 27 of their 15,912 transfers go to the shared
 * address, x402scan's seller rows are address-only, and the overlap is not the shared payee's
 * demand. No host is named as the x402scan seller here.
 */
export function SharedSellerOverlapCallout() {
  assertSharedSellerOverlapTraceable();
  const record = SHARED_SELLER_OVERLAP;
  const labels = SHARED_SELLER_OVERLAP_LABELS;

  return (
    <div
      className="board-callout"
      data-shared-seller-overlap
      data-shared-seller-capture-date={record.measured_on}
      data-shared-seller-source={record.source.file}
    >
      <div className="board-callout-head">
        <h3>The shared seller row and the overlap — {record.subject}, read {record.measured_on}</h3>
        <span className="board-tag" data-shared-seller-overlap-tag="true">
          not the shared payee&apos;s demand
        </span>
      </div>
      <p className="board-note" data-shared-seller-overlap-headline>
        <strong>{labels.headline}</strong>
      </p>
      <p className="board-note" data-shared-seller-overlap-six>
        {labels.six_buyers}
      </p>
      <p className="board-note" data-shared-seller-overlap-seller-rows>
        <strong>{labels.seller_rows}</strong>
      </p>
      <p className="board-note" data-shared-seller-overlap-listed-buyers>
        {labels.listed_buyers}
      </p>
      <p className="board-note" data-shared-seller-overlap-rule>
        {labels.rule}
      </p>
      <p className="board-note" data-shared-seller-overlap-window>
        Window: {record.window}. The host grouping on the shared payee is our host sweep, not x402scan.
      </p>
    </div>
  );
}

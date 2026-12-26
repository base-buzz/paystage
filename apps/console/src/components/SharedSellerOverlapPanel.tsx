import {
  SHARED_SELLER_OVERLAP,
  SHARED_SELLER_OVERLAP_LABELS,
  assertSharedSellerOverlapTraceable,
} from "@/lib/shared-payee-overlap";

/**
 * #1949 / R807 — the shared seller row label on `/market/payees`, beside the shared-payee
 * attribution. The 6 senders paying both 0x480cd4 and 0x3574 are multi-seller x402scan buyers
 * (unique_sellers 24–352); only 27 of their 15,912 transfers go to the shared address; the 46
 * listed buyers send 188 of 18,262 to it and 84% to 765 other seller rows. x402scan's seller rows
 * are address-only. The overlap is not the shared payee's demand.
 */
export function SharedSellerOverlapPanel() {
  assertSharedSellerOverlapTraceable();
  const record = SHARED_SELLER_OVERLAP;
  const labels = SHARED_SELLER_OVERLAP_LABELS;

  return (
    <section
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      id="shared-seller-overlap"
      data-shared-seller-overlap
      data-shared-seller-capture-date={record.measured_on}
      data-shared-seller-source={record.source.file}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        {record.subject} · the shared seller row · read {record.measured_on}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The shared seller row and the overlap
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-seller-overlap-headline>
        <strong>{labels.headline}</strong>
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-seller-overlap-six>
        {labels.six_buyers}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-seller-overlap-seller-rows>
        <strong>{labels.seller_rows}</strong>
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-seller-overlap-listed-buyers>
        {labels.listed_buyers}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-seller-overlap-rule>
        {labels.rule}
      </p>
      <p className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/50">
        Window: {record.window}. Source: <span className="font-mono">{record.source.file}</span> (
        <span className="font-mono">{record.source.sha256.slice(0, 12)}</span>), read {record.measured_on}. The host
        grouping on the shared payee is our host sweep, not x402scan.
      </p>
    </section>
  );
}

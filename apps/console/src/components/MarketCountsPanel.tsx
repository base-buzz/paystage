import {
  IDENTICAL_FIGURE_OVER_GROUPING,
  MARKET_COUNTS,
  MARKET_COUNTS_RECORDED_ON,
  marketCountLine,
  sellerCountLine,
} from "@/lib/payee-figures";

/**
 * Backlog #1117 / #1119 — the four market counts with their units and windows.
 *
 * One component renders the same four numbers on `/price-index` and `/board-site/method`: the line
 * cannot show `~1,310 sellers`, because every item carries one of the four units (`host listings`,
 * `identical-figure groups`, `payee addresses`, `shipping payees`) and its own window, the
 * identical-figure group count always carries its price-artefact label and R326's 28% over-grouping,
 * and the seller count printed beside it is the payee join's (2,361 payee records · 308 shipping
 * payees), never derived from the grouping.
 */
const DATE_TOKEN = /^\d{4}-\d{2}-\d{2}$/;

/** Keep a `YYYY-MM-DD` capture date on one line instead of breaking it at a hyphen in narrow columns. */
function keepDates(text: string) {
  return text.split(/(\d{4}-\d{2}-\d{2})/g).map((part, index) =>
    DATE_TOKEN.test(part) ? (
      <span key={`${part}-${index}`} className="market-counts-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function MarketCountsPanel({ className = "" }: { className?: string }) {
  const over = IDENTICAL_FIGURE_OVER_GROUPING;
  return (
    <section
      className={`market-counts${className ? ` ${className}` : ""}`}
      data-market-counts-wide={className.includes("market-counts-wide") ? "true" : undefined}
      aria-labelledby="market-counts-heading"
      data-market-counts
      data-over-grouping-pct={over.overGroupedPct}
    >
      <div className="market-counts-head">
        <h2 id="market-counts-heading">The four market counts, each with its unit</h2>
        <span className="market-counts-date">
          recorded <span className="market-counts-nowrap">{MARKET_COUNTS_RECORDED_ON}</span>
        </span>
      </div>
      <p className="market-counts-line" data-market-count-line>
        {marketCountLine()}
      </p>
      <p className="market-counts-summary">
        The four counts are different populations and are never added together. A host listing is not a seller. The
        identical-figure group count is a price artefact, not a seller count: {over.overGroupedPct}% of its multi-host
        groups are over-grouped ({over.overGroupedGroups} of {over.multiHostGroups} hold more than one payee, R326), so
        the grouping is a lower bound on sharing and derives no seller count.
      </p>
      <p className="market-counts-seller" data-market-count-seller-count>
        {sellerCountLine()}
      </p>
      <dl className="market-counts-grid">
        {MARKET_COUNTS.map((count) => (
          <div
            key={count.id}
            className="market-counts-item"
            data-market-count={count.id}
            data-market-count-unit={count.unit}
          >
            <dt>
              <span className="market-counts-value">{count.display}</span>{" "}
              <span className="market-counts-unit">{count.unit}</span>
            </dt>
            <dd className="market-counts-window" data-market-count-window>
              {keepDates(count.window)}
            </dd>
            <dd className="market-counts-meta" data-market-count-meta>
              {count.overGrouping
                ? `price artefact · ${count.overGrouping.overGroupedPct}% over-grouped (${count.overGrouping.overGroupedGroups} of ${count.overGrouping.multiHostGroups} multi-host groups) · proxy, lower bound on sharing`
                : keepDates(count.derivation)}
            </dd>
            <dd className="market-counts-note">{keepDates(count.note)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

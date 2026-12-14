import { MARKET_COUNTS, MARKET_COUNTS_RECORDED_ON, marketCountLine } from "@/lib/payee-figures";

/**
 * Backlog #1117 — the four market counts side by side with their units and windows.
 *
 * One component renders the same four numbers on `/price-index` and `/board-site/method`: the line
 * cannot show `~1,310 sellers`, because every item carries one of the four units (`host listings`,
 * `identical-figure groups`, `payee addresses`, `shipping payees`) and its own window, and the proxy
 * group always says it is a proxy and a lower bound on sharing.
 */
export function MarketCountsPanel({ className = "" }: { className?: string }) {
  return (
    <section
      className={`market-counts${className ? ` ${className}` : ""}`}
      data-market-counts-wide={className.includes("market-counts-wide") ? "true" : undefined}
      aria-labelledby="market-counts-heading"
      data-market-counts
    >
      <div className="market-counts-head">
        <h2 id="market-counts-heading">The four market counts, side by side</h2>
        <span className="market-counts-date">recorded {MARKET_COUNTS_RECORDED_ON}</span>
      </div>
      <p className="market-counts-line" data-market-count-line>
        {marketCountLine()}
      </p>
      <p className="market-counts-summary">
        The four counts are different populations and are never added together. A host listing is not a seller; the
        proxy group count is a lower bound on sharing, not an address count; the shipping payees are a subset of the
        payee addresses.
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
              {count.window}
            </dd>
            <dd className="market-counts-meta">
              {count.proxy ? "proxy, lower bound on sharing" : count.derivation}
            </dd>
            <dd className="market-counts-note">{count.note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

import {
  priceSourceBadge,
  priceSourceCohortLine,
  priceSourceLadderLine,
  priceSourceManifestLine,
  priceSourceOperationsLine,
  priceSourceProseLine,
  priceSourceRows,
} from "@/lib/host-price-source";

/**
 * The price-source ladder for no-`x-*` OpenAPI docs (#1531 / R506).
 *
 * A doc with no `x-*` mark is not price-less. Four no-mark docs answered 402 in R505; three of them
 * publish a `/.well-known/x402` manifest and the fourth (`importtariffcalculator.com`) prices only in
 * the 402 challenge. All four publish `llms.txt` as prose. Across the four, 22 of 33 documented
 * operations answer 402, read 2026-12-16.
 *
 * Every number here comes from the committed capture through `@/lib/host-price-source`; the page
 * retypes none of them, and the guard `scripts/check-price-source.mjs` re-derives each one.
 */
export function PriceSourceSection() {
  const rows = priceSourceRows();
  return (
    <section className="bs-section" id="price-source" aria-labelledby="price-source-heading" data-price-source>
      <h2 id="price-source-heading">Price source · a no-`x-*` doc is not price-less</h2>
      <p className="bs-prose" data-price-source-ladder>
        The ladder is explicit and ordered: <strong>{priceSourceLadderLine()}</strong>. A missing{" "}
        <code>x-*</code> extension is not evidence of a free API, and <code>llms.txt</code> is{" "}
        <strong>prose</strong> — it is recorded beside the ladder and never parsed as a price.
      </p>
      <p className="bs-prose" data-price-source-units>
        APIs and hosts are different units: one host can serve many APIs, and a path is not a host.
      </p>
      <p className="bs-callout" data-price-source-cohort>
        {priceSourceCohortLine()}
      </p>
      <p className="bs-prose" data-price-source-must-not-become>
        What this must never become: <strong>&ldquo;no x-* means no price&rdquo;</strong>. 4 of 11 no-mark docs
        charged and 3 of those 4 had a manifest. The 402 challenge remains the authority for pay/deny.
      </p>
      <div className="bs-price-source-grid">
        {rows.map((row) => (
          <article
            className="bs-price-source-card"
            key={row.host}
            data-price-source-card={priceSourceBadge(row)}
            data-price-source-host={row.host}
            data-price-source-label={row.priceSource.label}
            data-price-source-date={row.priceSource.date ?? row.readAt}
          >
            <h3>
              <a className="bs-price-source-host" href={row.origin ?? `https://${row.host}`} rel="nofollow noopener">
                {row.host}
              </a>
            </h3>
            <p className="bs-price-source-label" data-price-source-display>
              <span className={`bs-price-source-badge bs-price-source-badge-${priceSourceBadge(row)}`}>
                {row.priceSource.display}
              </span>
            </p>
            <dl className="bs-kv">
              <div>
                <dt>OpenAPI mark</dt>
                <dd data-price-source-openapi>
                  {row.openapi.hasAnyExtension ? (row.openapi.extensionKeys ?? []).join(", ") : "none"}
                </dd>
              </div>
              <div>
                <dt>/.well-known/x402</dt>
                <dd data-price-source-manifest>{priceSourceManifestLine(row)}</dd>
              </div>
              <div>
                <dt>llms.txt</dt>
                <dd data-price-source-prose>{priceSourceProseLine(row)}</dd>
              </div>
              <div>
                <dt>Operations 402</dt>
                <dd data-price-source-operations>{priceSourceOperationsLine(row)}</dd>
              </div>
              <div>
                <dt>Read</dt>
                <dd>
                  <span className="bs-nowrap">{row.readAt}</span>
                </dd>
              </div>
            </dl>
            <p className="bs-prose bs-price-source-detail">{row.priceSource.detail}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

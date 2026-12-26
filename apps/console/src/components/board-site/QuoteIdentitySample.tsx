import {
  QUOTE_IDENTITY,
  QUOTE_IDENTITY_CLASSES,
  quoteIdentityCanonicalHosts,
  quoteIdentityClassCounts,
  quoteIdentityClassDescription,
  quoteIdentityFlaggedRows,
  quoteIdentityIdentifierHosts,
  quoteIdentityLine,
  quoteIdentityNoResourceHosts,
  quoteIdentityNote,
  quoteIdentitySampleDate,
  quoteIdentitySchemeHosts,
  type QuoteIdentityRow,
} from "@/lib/quote-identity";

function IdentityRow({ row }: { row: QuoteIdentityRow }) {
  const flagText = row.mismatch ? "mismatch" : row.flagged ? "flagged path difference" : "not a mismatch";
  const labelText = row.label === row.class ? "" : ` (${row.label})`;
  return (
    <li
      className="bs-seller"
      data-quote-identity-row
      data-quote-identity-host={row.host}
      data-quote-identity-class={row.class}
      data-quote-identity-label={row.label}
      data-quote-identity-flagged={row.flagged ? "true" : "false"}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6, lineHeight: 1.55 }}
    >
      <span style={{ overflowWrap: "anywhere" }}>
        <a className="bs-seller-host" href={`/host/${row.host}`}>
          {row.host}
        </a>
        <span className="bs-seller-meta">
          {" "}
          · {row.method} <strong>called</strong> <code className="bs-code-inline" data-quote-identity-called-url>{row.called_url}</code>
        </span>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }}>
        <strong>quote</strong> <code className="bs-code-inline" data-quote-identity-resource-url>{row.resource_url ?? "no resource.url"}</code>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }}>
        <strong>description:</strong> <span data-quote-identity-description>{row.description ?? "no description"}</span>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }}>
        <span className={row.flagged ? "bs-quote-badge bs-quote-badge-flagged" : "bs-quote-badge"}>{row.class}</span>{" "}
        <strong data-quote-identity-label-text>{labelText.trim()}</strong> · {flagText} · probed{" "}
        <span className="bs-route-nowrap">{row.probed_on}</span>
      </span>
    </li>
  );
}

function IdentityGroup({
  title,
  rows,
  note,
  dataAttr,
}: {
  title: string;
  rows: QuoteIdentityRow[];
  note: string;
  dataAttr: string;
}) {
  if (rows.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <p className="bs-prose">{note}</p>
      <ul className="bs-sellers" data-quote-identity-group={dataAttr}>
        {rows.map((row) => (
          <IdentityRow key={`${dataAttr}-${row.host}`} row={row} />
        ))}
      </ul>
    </>
  );
}

/**
 * The dated R609 quote-identity sample on `/sellers` (#1653).
 *
 * Every row shows the called URL beside the quote's resource.url and description, with its
 * class and flag. The 10 path-diff and 2 relative-path rows are flagged; the 7 hergertsynthora
 * subhost mappings are labelled canonical mappings; the 57 same-path canonical hosts are called
 * out as not mismatches; the 24 no-resource-url rows (mostly v1-body) are kept separate.
 */
export function QuoteIdentitySample() {
  const classes = quoteIdentityClassCounts();
  const flaggedRows = quoteIdentityFlaggedRows();
  const canonicalHosts = quoteIdentityCanonicalHosts();
  const schemeHosts = quoteIdentitySchemeHosts();
  const noResourceHosts = quoteIdentityNoResourceHosts();
  const identifierHosts = quoteIdentityIdentifierHosts();
  return (
    <section
      className="bs-section bs-census-funnel bs-quote-identity"
      aria-labelledby="quote-identity-heading"
      data-quote-identity-sample
      data-quote-identity-date={quoteIdentitySampleDate()}
      data-quote-identity-sample-count={QUOTE_IDENTITY.still_402}
      data-quote-identity-population={QUOTE_IDENTITY.sample}
    >
      <div className="board-section-head">
        <h2 id="quote-identity-heading">Quote identity — resource.url vs called URL</h2>
        <span className="board-section-sub">
          {QUOTE_IDENTITY.still_402} of {QUOTE_IDENTITY.sample} re-probed census 402 envelopes still answered 402 on{" "}
          <span className="bs-route-nowrap">{QUOTE_IDENTITY.measured_on}</span>
        </span>
      </div>
      <p className="bs-callout" data-quote-identity-line>
        <strong>{quoteIdentityLine()}</strong>
      </p>
      <p className="bs-prose" data-quote-identity-note>
        {quoteIdentityNote()}
      </p>
      <dl className="bs-kv" data-quote-identity-class-counts>
        {QUOTE_IDENTITY_CLASSES.map((cls) => (
          <div key={cls}>
            <dt>{cls}</dt>
            <dd>
              <strong>{classes[cls]}</strong> {quoteIdentityClassDescription(cls)}
            </dd>
          </div>
        ))}
      </dl>
      <h3>Flagged path differences ({flaggedRows.length}: 10 path-diff + 2 relative-path)</h3>
      <p className="bs-prose">
        The 10 path-diff rows include 7 hergertsynthora subhost to api canonical mappings (not a wrong seller), 2 path
        mismatches (codex, aidatatools /api/api to /api) and 1 aurelianflo :address probe placeholder excluded from
        seller mismatches. The 2 relative-path rows are nexus-m2m and xibz. The 57 same-path canonical hosts are not
        mismatches; the 24 no-resource-url rows (mostly v1-body) cannot be compared.
      </p>
      <ul className="bs-sellers" data-quote-identity-flagged>
        {flaggedRows.map((row) => (
          <IdentityRow key={`flagged-${row.host}`} row={row} />
        ))}
      </ul>
      <IdentityGroup
        dataAttr="data-quote-identity-canonical-hosts"
        title={`Same path, canonical host (${canonicalHosts.length}) — not a mismatch`}
        rows={canonicalHosts}
        note="The quote names the same path on another (canonical/alias) host. This is a canonical host, not a path mismatch."
      />
      <IdentityGroup
        dataAttr="data-quote-identity-scheme-hosts"
        title={`Same host and path, http vs https (${schemeHosts.length})`}
        rows={schemeHosts}
        note="A scheme note, not a route mismatch."
      />
      <IdentityGroup
        dataAttr="data-quote-identity-no-resource-hosts"
        title={`No resource.url (${noResourceHosts.length}) — mostly v1-body`}
        rows={noResourceHosts}
        note="These quotes carry no resource.url to compare; the board records no resource.url rather than a mismatch."
      />
      <IdentityGroup
        dataAttr="data-quote-identity-identifier-hosts"
        title={`Identifier-only (${identifierHosts.length}) — no path to compare`}
        rows={identifierHosts}
        note="A service-name identifier, not a URL."
      />
      <details>
        <summary>
          All {QUOTE_IDENTITY.still_402} sampled quote rows — called URL, quote resource.url, description and class (
          {QUOTE_IDENTITY.measured_on})
        </summary>
        <ul className="bs-sellers" data-quote-identity-rows>
          {QUOTE_IDENTITY.rows.map((row) => (
            <IdentityRow key={`all-${row.host}`} row={row} />
          ))}
        </ul>
      </details>
    </section>
  );
}

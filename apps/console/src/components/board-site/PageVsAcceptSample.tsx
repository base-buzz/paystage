import {
  ADVERTISED_LABEL,
  PAGE_VS_ACCEPT,
  PAGE_VS_ACCEPT_COUNTS,
  QUOTE_LABEL,
  pageVsAcceptSampleDate,
  type PriceFieldRow,
} from "@/lib/page-vs-accept";

function badgeStyle(colour: string) {
  return {
    display: "inline-block",
    maxWidth: "100%",
    padding: "4px 10px",
    border: `1px solid color-mix(in srgb, ${colour} 55%, var(--lp-line))`,
    borderRadius: 999,
    color: colour,
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: "0.02em",
    lineHeight: 1.35,
    overflowWrap: "anywhere" as const,
    whiteSpace: "normal" as const,
  };
}

const usd = (value: number) => (Number.isInteger(value) ? `$${value}` : `$${value}`);

function QuoteAccepts({ row }: { row: PriceFieldRow }) {
  return (
    <>
      {row.quote.byNetwork.map((net) => (
        <span key={net.network} style={{ display: "block", overflowWrap: "anywhere" }}>
          <code className="bs-code-inline">{net.network}</code>{" "}
          {net.pricesUsd.map((price, index) => (
            <span key={`${net.network}-${price}`}>
              {index > 0 ? " / " : ""}
              <strong>{usd(price)}</strong>
            </span>
          ))}{" "}
          <span className="bs-seller-meta">
            ({net.accepts.map((accept) => `${accept.amount} ${accept.asset}`).join(", ")})
          </span>
        </span>
      ))}
    </>
  );
}

function PriceFieldRowItem({ row }: { row: PriceFieldRow }) {
  const colour = row.direction === "higher" ? "var(--lp-amber)" : row.direction === "mixed" ? "var(--lp-red)" : "var(--lp-mint)";
  return (
    <li
      className="bs-seller"
      data-page-vs-accept-row
      data-page-vs-accept-host={row.host}
      data-page-vs-accept-direction={row.direction}
      data-page-vs-accept-which-is-quote={row.whichIsQuote}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6, lineHeight: 1.55 }}
    >
      <span style={{ overflowWrap: "anywhere" }}>
        <a className="bs-seller-host" href={`/host/${row.host}`}>
          {row.host}
        </a>
        <span className="bs-seller-meta">
          {" "}
          · {row.method ?? "GET"} <code className="bs-code-inline">{row.path ?? row.host}</code>
        </span>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }} data-page-vs-accept-advertised>
        <strong>advertised/cheapest pagePrice</strong>{" "}
        <code className="bs-code-inline">{usd(row.advertised.usd)}</code> — not a quote
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }} data-page-vs-accept-quote>
        <strong>quote — 402 accept</strong>{" "}
        <span className="bs-seller-meta">
          <QuoteAccepts row={row} />
        </span>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }}>
        <span style={badgeStyle(colour)}>{row.direction === "higher" ? "page higher than every accept" : row.direction === "lower" ? (row.pageZero ? "pagePrice 0 vs positive accept" : "page lower than every accept") : "mixed — page matches no accept"}</span>{" "}
        <strong>quote: 402 accept</strong> · advertised: pagePrice{row.factor !== null ? ` · ${row.factor.toFixed(1)}× advertised/accept` : ""}
      </span>
    </li>
  );
}

function NetworkVaryingRow({ row }: { row: PriceFieldRow }) {
  return (
    <li
      className="bs-seller"
      data-page-vs-accept-network-row={row.host}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6, lineHeight: 1.55 }}
    >
      <span style={{ overflowWrap: "anywhere" }}>
        <a className="bs-seller-host" href={`/host/${row.host}`}>
          {row.host}
        </a>
        <span className="bs-seller-meta">
          {" "}
          · advertised/cheapest pagePrice <code className="bs-code-inline">{usd(row.advertised.usd)}</code> (not a quote)
        </span>
      </span>
      <span className="bs-seller-meta" style={{ overflowWrap: "anywhere" }}>
        <strong>quote — 402 accept, per network</strong>
        <QuoteAccepts row={row} />
      </span>
    </li>
  );
}

/**
 * The dated R647 census price field on `/sellers` (#1705).
 *
 * Every differing host carries the 402 accept quote (amount, network, asset) beside the observatory's
 * advertised/cheapest pagePrice. The 85 page-higher outliers and 106 page-zero hosts are called out;
 * the 246 network-varying hosts carry every network's accept price. The 402 accept is the quote.
 */
export function PageVsAcceptSample() {
  const counts = PAGE_VS_ACCEPT_COUNTS;
  const differing = PAGE_VS_ACCEPT.differingHosts;
  const higher = PAGE_VS_ACCEPT.pageHigherOutliers;
  const zero = PAGE_VS_ACCEPT.pageZeroHosts;
  const zeroHosts = new Set(zero.map((row) => row.host));
  const outlierHosts = new Set(higher.map((row) => row.host));
  const remainingLower = differing.filter((row) => row.direction === "lower" && !zeroHosts.has(row.host));
  const mixed = differing.filter((row) => row.direction === "mixed");
  const higherRows = differing.filter((row) => outlierHosts.has(row.host));
  const zeroRows = differing.filter((row) => zeroHosts.has(row.host));
  const varying = PAGE_VS_ACCEPT.networkVaryingHosts;
  return (
    <section
      className="bs-section bs-census-funnel bs-page-vs-accept"
      aria-labelledby="page-vs-accept-heading"
      data-page-vs-accept-sample
      data-page-vs-accept-date={pageVsAcceptSampleDate()}
      data-page-vs-accept-differ={counts.differ}
      data-page-vs-accept-higher={counts.higher}
      data-page-vs-accept-page-zero={counts.pageZero}
      data-page-vs-accept-network-varying={counts.networkVarying}
    >
      <div className="board-section-head">
        <h2 id="page-vs-accept-heading">The 402 accept is the quote — pagePrice is advertised/cheapest</h2>
        <span className="board-section-sub">
          {counts.both.toLocaleString("en-US")} census hosts hold both · measured{" "}
          <span className="bs-route-nowrap">{pageVsAcceptSampleDate()}</span>
        </span>
      </div>
      <p className="bs-callout" data-page-vs-accept-statement>
        <strong>{PAGE_VS_ACCEPT.labels.statement}</strong>
      </p>
      <p className="bs-prose">
        <strong>{QUOTE_LABEL}</strong> is the amount in the seller&apos;s payment challenge on the route and network a
        payer calls, with its network and asset. <strong>{ADVERTISED_LABEL}</strong> is the observatory listing&apos;s
        price — a listing, not a quote. Of {counts.both.toLocaleString("en-US")} hosts holding both,{" "}
        {counts.match.toLocaleString("en-US")} ({counts.matchPct}%) match and {counts.differ.toLocaleString("en-US")} (
        {counts.differPct}%) differ.
      </p>
      <dl className="bs-kv" data-page-vs-accept-counts>
        <div>
          <dt>both</dt>
          <dd>
            <strong>{counts.both.toLocaleString("en-US")}</strong> census hosts with a pagePrice and a 402 accept
          </dd>
        </div>
        <div>
          <dt>match</dt>
          <dd>
            <strong>{counts.match.toLocaleString("en-US")}</strong> ({counts.matchPct}%) the pagePrice equals an accept
          </dd>
        </div>
        <div>
          <dt>differ</dt>
          <dd>
            <strong>{counts.differ.toLocaleString("en-US")}</strong> ({counts.differPct}%) the 402 accept is the quote
          </dd>
        </div>
        <div>
          <dt>page higher</dt>
          <dd>
            <strong>{counts.higher.toLocaleString("en-US")}</strong> advertise more than every accept — called out below
          </dd>
        </div>
        <div>
          <dt>page lower</dt>
          <dd>
            <strong>{counts.lower.toLocaleString("en-US")}</strong> advertise less — <strong>{counts.pageZero.toLocaleString("en-US")}</strong> at
            pagePrice 0 with a positive accept
          </dd>
        </div>
        <div>
          <dt>mixed</dt>
          <dd>
            <strong>{counts.mixed.toLocaleString("en-US")}</strong> accepts differ and the page matches none
          </dd>
        </div>
        <div>
          <dt>network-varying</dt>
          <dd>
            <strong>{counts.networkVarying.toLocaleString("en-US")}</strong> hosts quote different accept prices across their accepts — per-network
            prices below
          </dd>
        </div>
      </dl>
      <h3 data-page-vs-accept-higher-heading>
        Page higher than every accept — {higher.length} outliers called out
      </h3>
      <p className="bs-prose">
        These hosts advertise a pagePrice above every 402 accept they quote. The 402 accept is the quote a payer faces;
        the advertised/cheapest pagePrice is a listing, not a quote.
      </p>
      <ul className="bs-sellers" data-page-vs-accept-higher>
        {higherRows.map((row) => (
          <PriceFieldRowItem key={`higher-${row.host}`} row={row} />
        ))}
      </ul>
      <h3 data-page-vs-accept-page-zero-heading>
        PagePrice 0 with a positive accept — {zero.length} hosts called out
      </h3>
      <p className="bs-prose">
        The observatory lists these hosts free while the seller&apos;s 402 challenge quotes a positive amount. The
        accept is the quote.
      </p>
      <ul className="bs-sellers" data-page-vs-accept-zero>
        {zeroRows.map((row) => (
          <PriceFieldRowItem key={`zero-${row.host}`} row={row} />
        ))}
      </ul>
      <details data-page-vs-accept-remaining>
        <summary>
          Other differing hosts — {remainingLower.length} page lower and {mixed.length} mixed (total differing {differing.length})
        </summary>
        <ul className="bs-sellers" data-page-vs-accept-remaining-list>
          {[...remainingLower, ...mixed].map((row) => (
            <PriceFieldRowItem key={`other-${row.host}`} row={row} />
          ))}
        </ul>
      </details>
      <h3 data-page-vs-accept-network-heading>
        Network-varying hosts — {varying.length} with per-network accept prices
      </h3>
      <p className="bs-prose">
        Each host below quotes more than one accept price. The price a payer faces is the accept on the network they call,
        so every network&apos;s accept is shown beside the advertised/cheapest pagePrice.
      </p>
      <details data-page-vs-accept-network-vary>
        <summary>
          Open the {varying.length} network-varying hosts with every network&apos;s 402 accept price
        </summary>
        <ul className="bs-sellers" data-page-vs-accept-network-list>
          {varying.map((row) => (
            <NetworkVaryingRow key={`vary-${row.host}`} row={row} />
          ))}
        </ul>
      </details>
    </section>
  );
}

import {
  PRODUCT_ENDPOINTS,
  classifyEndpoint,
  endpointLabel,
  endpointStatusLabel,
  formatEndpointCount,
  freeEndpointRows,
  missingEndpointRows,
  otherEndpointRows,
  productAnchor,
  type EndpointKind,
  type ProductEndpointEntry,
  type ProductEndpointsSnapshot,
  type ProductEndpoint,
} from "@/lib/product-endpoints";

const KIND_CLASS: Record<EndpointKind, string> = {
  paid: "bs-endpoint-kind-paid",
  free: "bs-endpoint-kind-free",
  missing: "bs-endpoint-kind-missing",
  other: "bs-endpoint-kind-other",
};

function EndpointLabel({ endpoint }: { endpoint: ProductEndpoint }) {
  const kind = classifyEndpoint(endpoint);
  return (
    <span className={`bs-endpoint-kind ${KIND_CLASS[kind]}`} data-endpoint-label={kind} data-endpoint-kind={kind}>
      {endpointLabel(endpoint)}
    </span>
  );
}

function EndpointSpotlight({
  title,
  id,
  marker,
  note,
  rows,
  measuredOn,
}: {
  title: string;
  id: string;
  marker: string;
  note: string;
  rows: ProductEndpointEntry[];
  measuredOn: string;
}) {
  return (
    <section className="bs-section" aria-labelledby={id} data-endpoint-spotlight={marker}>
      <div className="board-section-head">
        <h2 id={id}>{title}</h2>
        <span className="board-section-sub">
          {formatEndpointCount(rows.length)} endpoint{rows.length === 1 ? "" : "s"} · probed {measuredOn}
        </span>
      </div>
      <p className="bs-prose">{note}</p>
      {rows.length === 0 ? (
        <p className="bs-prose">No documented endpoint answered this class in the {measuredOn} probe.</p>
      ) : (
        <div className="bs-endpoint-table-wrap" {...{ [marker]: "" }}>
          <table className="bs-evidence bs-endpoint-table bs-endpoint-spotlight">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Method</th>
                <th scope="col">Documented path</th>
                <th scope="col">Measured</th>
                <th scope="col">Label</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ product, endpoint }, index) => (
                <tr
                  key={`${product.name}:${endpoint.method}:${endpoint.path}:${endpoint.status}:${index}`}
                  data-endpoint-row
                  data-endpoint-kind={classifyEndpoint(endpoint)}
                  data-product={product.name}
                  data-endpoint-method={endpoint.method}
                  data-endpoint-path={endpoint.path}
                >
                  <td data-label="Product">
                    <a href={`#${productAnchor(product.name)}`}>
                      <strong>{product.name}</strong>
                    </a>
                  </td>
                  <td data-label="Method">
                    <code>{endpoint.method}</code>
                  </td>
                  <td data-label="Documented path">
                    <code>{endpoint.path}</code>
                  </td>
                  <td data-label="Measured">
                    <span className="bs-endpoint-nowrap">{endpointStatusLabel(endpoint)} · {measuredOn}</span>
                  </td>
                  <td data-label="Label">
                    <EndpointLabel endpoint={endpoint} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * The 402board product/endpoint view (#1376).
 *
 * The page reads the committed snapshot, so the same six 200 endpoints always render as `free` and
 * the 404 paths always render as `missing`. A product's paid-endpoint count is derived from its
 * 402 answers only; free, missing and other paths are shown beside it and never counted as paid.
 */
export function ProductEndpointView({ snapshot = PRODUCT_ENDPOINTS }: { snapshot?: ProductEndpointsSnapshot }) {
  const summary = snapshot.summary;
  const free = freeEndpointRows(snapshot);
  const missing = missingEndpointRows(snapshot);
  const other = otherEndpointRows(snapshot);
  const nonPaidProducts = snapshot.products.filter(
    (product) => product.freeEndpointCount + product.missingEndpointCount + product.otherEndpointCount > 0,
  );

  return (
    <div className="bs-product-endpoints" data-product-endpoints>
      <section className="bs-section" aria-labelledby="endpoint-summary-heading">
        <div className="board-section-head">
          <h2 id="endpoint-summary-heading">The endpoint classification</h2>
          <span className="board-section-sub">
            probed <span className="bs-endpoint-nowrap">{snapshot.measuredOn}</span> · {formatEndpointCount(summary.documentedEndpoints)} documented endpoints
          </span>
        </div>
        <dl className="bs-endpoint-summary" data-endpoint-summary>
          <div>
            <dt>Products</dt>
            <dd data-summary-products>{formatEndpointCount(summary.products)}</dd>
          </div>
          <div>
            <dt>Documented endpoints</dt>
            <dd data-summary-endpoints>{formatEndpointCount(summary.documentedEndpoints)}</dd>
          </div>
          <div>
            <dt>Paid · 402</dt>
            <dd data-summary-paid>{formatEndpointCount(summary.paid)}</dd>
          </div>
          <div>
            <dt>Free · 200</dt>
            <dd data-summary-free>{formatEndpointCount(summary.free)}</dd>
          </div>
          <div>
            <dt>Missing · 404</dt>
            <dd data-summary-missing>{formatEndpointCount(summary.missing)}</dd>
          </div>
          <div>
            <dt>Other</dt>
            <dd data-summary-other>{formatEndpointCount(summary.other)}</dd>
          </div>
        </dl>
        <p className="bs-callout" data-endpoint-rule>
          <strong>Classified by what the endpoint answered, not by the product&apos;s price line.</strong> Each of the{" "}
          {formatEndpointCount(summary.documentedEndpoints)} documented endpoints was called once on{" "}
          {snapshot.measuredOn}. A <strong>200 with no payment challenge is free</strong> — not missing a 402 and not a
          price. A <strong>404 is missing</strong>, never free. A <strong>402 is paid</strong> at the challenge amount.
          A product&apos;s paid-endpoint count excludes its free, missing and other endpoints. Five of the six free
          endpoints carry no &ldquo;free&rdquo; word in their product document; fleetdata&apos;s <code>/v1/portals</code>{" "}
          says &ldquo;free portal list&rdquo;. This view labels what the probe measured; it does not claim the catalogue
          is wrong.
        </p>
      </section>

      <EndpointSpotlight
        title="Free endpoints"
        id="free-endpoints-heading"
        marker="data-free-endpoints"
        note="These documented endpoints answered HTTP 200 with no payment challenge. They render as free, with no price and no missing-402 label, even when the product's Price line names a per-call price for its paid paths."
        rows={free}
        measuredOn={snapshot.measuredOn}
      />

      <EndpointSpotlight
        title="Missing paths"
        id="missing-endpoints-heading"
        marker="data-missing-endpoints"
        note="These documented paths answered HTTP 404. A 404 is shown as missing, never as free — the probe reached the route and got no free answer."
        rows={missing}
        measuredOn={snapshot.measuredOn}
      />

      <EndpointSpotlight
        title="Other answers"
        id="other-endpoints-heading"
        marker="data-other-endpoints"
        note="These documented endpoints answered something other than 200, 402 or 404. They are not classified as free or paid; the status is printed."
        rows={other}
        measuredOn={snapshot.measuredOn}
      />

      <section className="bs-section" aria-labelledby="products-endpoints-heading" data-products-with-endpoints>
        <div className="board-section-head">
          <h2 id="products-endpoints-heading">Products and their paid-endpoint count</h2>
          <span className="board-section-sub">
            {formatEndpointCount(snapshot.products.length)} products · {formatEndpointCount(summary.documentedEndpoints)}{" "}
            endpoints · {snapshot.measuredOn}
          </span>
        </div>
        <p className="bs-prose">
          Every product&apos;s paid-endpoint count counts only the endpoints that answered 402. Free (200), missing (404)
          and other answers are shown beside it and are excluded from the paid count; they are never priced or counted as
          paid.
        </p>
        <div className="bs-endpoint-table-wrap">
          <table className="bs-evidence bs-endpoint-table bs-endpoint-product-summary">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Documented</th>
                <th scope="col">Paid · 402 only</th>
                <th scope="col">Free</th>
                <th scope="col">Missing</th>
                <th scope="col">Other</th>
                <th scope="col">Category</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.products.map((product) => (
                <tr
                  key={product.name}
                  id={productAnchor(product.name)}
                  data-product-row
                  data-product={product.name}
                  data-paid-endpoint-count={product.paidEndpointCount}
                >
                  <th scope="row" data-label="Product">
                    <strong>{product.name}</strong>
                  </th>
                  <td data-label="Documented" data-product-documented>
                    {formatEndpointCount(product.documentedEndpoints)}
                  </td>
                  <td data-label="Paid · 402 only" data-product-paid>
                    {formatEndpointCount(product.paidEndpointCount)}
                  </td>
                  <td data-label="Free" data-product-free>
                    {formatEndpointCount(product.freeEndpointCount)}
                  </td>
                  <td data-label="Missing" data-product-missing>
                    {formatEndpointCount(product.missingEndpointCount)}
                  </td>
                  <td data-label="Other" data-product-other>
                    {formatEndpointCount(product.otherEndpointCount)}
                  </td>
                  <td data-label="Category">{product.category ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3>Products with a non-paid endpoint</h3>
        <p className="bs-prose">
          These {formatEndpointCount(nonPaidProducts.length)} products carry at least one free, missing or other endpoint.
          Each row shows the documented method and path with the answer the probe recorded.
        </p>
        <div className="bs-endpoint-products">
          {nonPaidProducts.map((product) => (
            <article
              key={product.name}
              className="bs-endpoint-product"
              data-product-row
              data-product={product.name}
              data-paid-endpoint-count={product.paidEndpointCount}
            >
              <div className="bs-endpoint-product-head">
                <span className="bs-endpoint-product-name">
                  <strong>{product.name}</strong>
                  {product.category ? <span className="bs-endpoint-product-category">{product.category}</span> : null}
                </span>
                <span className="bs-endpoint-product-meta">
                  {formatEndpointCount(product.paidEndpointCount)} paid ·{" "}
                  {formatEndpointCount(product.freeEndpointCount)} free ·{" "}
                  {formatEndpointCount(product.missingEndpointCount)} missing
                  {product.otherEndpointCount > 0
                    ? ` · ${formatEndpointCount(product.otherEndpointCount)} other`
                    : ""}
                </span>
              </div>
              <div className="bs-endpoint-product-body">
                <p className="bs-endpoint-product-source">
                  <code>{product.host}</code>
                  {product.priceUsdc ? (
                    <>
                      {" · "}document Price line <code>{product.priceUsdc} USDC per call</code>
                    </>
                  ) : null}
                  {" · "}measured {snapshot.measuredOn}
                </p>
                <div className="bs-endpoint-table-wrap">
                  <table className="bs-evidence bs-endpoint-table">
                    <thead>
                      <tr>
                        <th scope="col">Method</th>
                        <th scope="col">Documented path</th>
                        <th scope="col">Measured</th>
                        <th scope="col">Label</th>
                      </tr>
                    </thead>
                    <tbody>
                      {product.endpoints.map((endpoint, index) => (
                        <tr
                          key={`${endpoint.method}:${endpoint.path}:${endpoint.resolvedPath}:${endpoint.status}:${index}`}
                          data-endpoint-row
                          data-endpoint-kind={classifyEndpoint(endpoint)}
                          data-product={product.name}
                          data-endpoint-method={endpoint.method}
                          data-endpoint-path={endpoint.path}
                        >
                          <td data-label="Method">
                            <code>{endpoint.method}</code>
                          </td>
                          <td data-label="Documented path">
                            <code>{endpoint.path}</code>
                          </td>
                          <td data-label="Measured">
                            {endpointStatusLabel(endpoint)} · {snapshot.measuredOn}
                          </td>
                          <td data-label="Label">
                            <EndpointLabel endpoint={endpoint} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

import {
  ATLAS_ROUTE_PRICES,
  agreementClass,
  agreementLabel,
  agreementState,
  challengeAssetLabel,
  challengePriceLabel,
  challengeSourceLabel,
  challengeWithoutDocumentPriceRows,
  countLabel,
  disagreementRows,
  documentPriceLabel,
  routePriceKey,
  sortRoutePriceRows,
  type AtlasRoutePriceRow,
  type AtlasRoutePriceSnapshot,
} from "@/lib/atlas-route-prices";

function PriceValue({
  row,
  kind,
}: {
  row: AtlasRoutePriceRow;
  kind: "document" | "challenge";
}) {
  if (kind === "document") {
    const declared = row.docPrice !== null;
    return (
      <div className="bs-price-cell">
        <span
          className={declared ? "bs-price-value" : "bs-price-value bs-price-value-missing"}
          title={declared ? `x-payment-info.price.amount = ${row.docPriceRaw ?? row.docPriceText}` : (row.docPriceNote ?? undefined)}
        >
          {documentPriceLabel(row)}
        </span>
        <span className="bs-price-note">{declared ? "x-payment-info" : row.docPriceNote}</span>
      </div>
    );
  }
  const read = row.challengePrice !== null;
  return (
    <div className="bs-price-cell">
      <span className={read ? "bs-price-value" : "bs-price-value bs-price-value-missing"}>
        {challengePriceLabel(row)}
      </span>
      <span className="bs-price-note">{row.conversionNote ?? challengeSourceLabel(row)}</span>
    </div>
  );
}

function RoutePriceRows({ rows }: { rows: AtlasRoutePriceRow[] }) {
  return (
    <div className="board-table-wrap bs-price-wrap">
      <table className="board-table bs-price-table" data-route-price-table>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Route</th>
            <th scope="col">Document price</th>
            <th scope="col">Challenge price</th>
            <th scope="col">Agreement</th>
            <th scope="col">Challenge asset</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const state = agreementState(row.agreement);
            return (
              <tr
                key={routePriceKey(row)}
                id={`route-price-${index + 1}`}
                className={`bs-price-row bs-price-row-${state}`}
                data-route-price-row
                data-route-host={row.host}
                data-price-agreement={row.agreement}
                data-price-agrees={row.priceAgrees === null ? "unknown" : String(row.priceAgrees)}
              >
                <td data-label="#" className="board-rank">
                  {index + 1}
                </td>
                <td data-label="Route" className="bs-price-route-cell">
                  <div className="bs-price-cell">
                    <span className="bs-price-host">{row.host}</span>
                    <span className="bs-price-route">
                      <code className="bs-price-method">{row.method}</code>
                      <code className="bs-price-path">{row.path}</code>
                    </span>
                  </div>
                </td>
                <td data-label="Document price">
                  <PriceValue row={row} kind="document" />
                </td>
                <td data-label="Challenge price">
                  <PriceValue row={row} kind="challenge" />
                </td>
                <td data-label="Agreement">
                  <div className="bs-price-cell">
                    <span className={`bs-price-badge ${agreementClass(row.agreement)}`}>
                      {agreementLabel(row)}
                    </span>
                    <span className="bs-price-note">
                      {row.agreement === "agrees"
                        ? "document matches the 402 challenge"
                        : row.agreement === "no-document-price"
                          ? "challenge price is still shown"
                          : row.agreement === "no-challenge"
                            ? "no 402 challenge to compare"
                            : row.agreement === "unconverted-challenge"
                              ? "asset decimals unknown; not converted"
                              : "challenge remains the authority"}
                    </span>
                  </div>
                </td>
                <td data-label="Challenge asset">
                  <div className="bs-price-cell">
                    <span className="bs-price-asset" title={row.challengeNetwork ?? undefined}>
                      {challengeAssetLabel(row)}
                    </span>
                    <span className="bs-price-note">{challengeSourceLabel(row)}</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The route-price rows: every probed route shows its document price beside its 402 challenge price, and any
 * disagreement is named at the top and sorted first in the table so it can never be hidden below an agreement.
 */
export function RoutePriceTable({
  snapshot = ATLAS_ROUTE_PRICES,
}: {
  snapshot?: AtlasRoutePriceSnapshot;
}) {
  const rows = sortRoutePriceRows(snapshot.rows);
  const disagreements = disagreementRows(rows);
  const challengeOnly = challengeWithoutDocumentPriceRows(rows);
  const answered402 = snapshot.population.probeStatus["402"] ?? 0;

  return (
    <>
      <section className="bs-section" aria-labelledby="disagreements-heading" data-disagreement-section>
        <h2 id="disagreements-heading">Disagreements</h2>
        {disagreements.length === 0 ? (
          <p className="bs-prose">
            <strong>No probed route disagrees.</strong> All {countLabel(snapshot.population.withBothPrices)} routes that
            carry both a document price and a 402 challenge quote the same USD amount after converting the challenge by
            its asset&apos;s decimals. If a later probe disagrees, it is listed here first and flagged in the table
            below — never averaged away or hidden.
          </p>
        ) : (
          <>
            <p className="bs-prose">
              <strong>
                {countLabel(disagreements.length)} probed route{disagreements.length === 1 ? "" : "s"} disagree
                {disagreements.length === 1 ? "s" : ""} with the 402 challenge.
              </strong>{" "}
              The challenge remains the authority for pay/deny; the document quote is shown beside it and flagged.
            </p>
            <ul className="bs-price-disagreement-list" data-disagreement-list>
              {disagreements.map((row) => (
                <li key={routePriceKey(row)} data-price-agrees="false">
                  <code>{row.host}</code> <code>{row.method}</code> <code>{row.path}</code> — document{" "}
                  <strong>{row.docPriceText ?? "not declared"}</strong>, challenge{" "}
                  <strong>{row.challengePriceText ?? "not read"}</strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {challengeOnly.length > 0 ? (
        <p className="bs-callout" data-challenge-only-note>
          <strong>Challenge price without a document price.</strong> {countLabel(challengeOnly.length)} of{" "}
          {countLabel(answered402)} routes that answered 402 declare no document price; their 402 challenge still
          supplies the price (
          {challengeOnly
            .slice(0, 3)
            .map((row) => `${row.challengePriceText} at ${row.host}`)
            .join(", ")}
          {challengeOnly.length > 3 ? ", …" : ""}). A missing document price is not a disagreement.
        </p>
      ) : null}

      <section className="bs-section" aria-labelledby="route-price-rows-heading">
        <h2 id="route-price-rows-heading">Every probed route</h2>
        <p className="bs-prose">
          {countLabel(rows.length)} marked paths probed from the OpenAPI sample. Each row shows the document price
          declared by <code>x-payment-info</code> and the price quoted by the paid route&apos;s 402 challenge, converted
          from atomic units by its asset&apos;s decimals. Disagreements sort first; a missing side is named rather than
          shown as a zero.
        </p>
        <RoutePriceRows rows={rows} />
      </section>
    </>
  );
}

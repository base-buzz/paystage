import {
  HOST_VS_PAYEE_CLARIFICATION,
  PAYEE_CAPTURE_DATE,
  PAYEE_MAP,
  assertSellerDisclosure,
  formatCount,
  payeeListingCaption,
  sellerCountDiscrepancySentence,
  sellerCountDisclosure,
  sellerCountSentence,
  sellerExclusionSentence,
  shortPayee,
  topPayeeCatalogue,
} from "@/lib/payee-map";

/**
 * The listings ranking, with the market's seller count published as distinct payees (#906).
 *
 * The count and its sample/date come from `payee-map.ts`; the catalogue names the largest payees by
 * distinct host count as **one row per payee**, so a payee with 69 hosts is not read as 69 sellers. The
 * heading names the dimension (#907): this ranks host listings, not sellers.
 */
export function SellerCountCatalogue() {
  const rows = topPayeeCatalogue();
  const disclosure = sellerCountDisclosure();
  assertSellerDisclosure(disclosure);
  return (
    <section className="board-section board-ranking" aria-labelledby="listings-ranking-heading" data-seller-count data-ranking="listings">
      <div className="board-section-head">
        <h2 id="listings-ranking-heading">Ranked by listings</h2>
        <span className="board-section-sub">
          distinct payees · capture {PAYEE_CAPTURE_DATE} · {formatCount(PAYEE_MAP.sampleItems)} items
        </span>
      </div>

      <p className="board-summary" data-seller-count-sentence>
        {sellerCountSentence()}
      </p>
      <p className="board-note" data-seller-count-discrepancy>
        {sellerCountDiscrepancySentence()}
      </p>
      <p className="board-note" data-seller-exclusions>
        {sellerExclusionSentence(disclosure)}{" "}
        <a className="underline underline-offset-2" href="/api/market/sellers">
          The same count, population and exclusion list as JSON
        </a>
        .
      </p>
      <p className="board-note" data-host-vs-payee-clarification>
        {HOST_VS_PAYEE_CLARIFICATION}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-payee-catalogue>
          <caption className="board-caption" data-ranking-caption>
            {payeeListingCaption()}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Payee</th>
              <th
                scope="col"
                title="How many distinct hosts in the capture advertise this payee. The payee is one catalogue; this is its size."
              >
                Distinct hosts
              </th>
              <th scope="col" title="Items in the capture that name this payee. Accepts are not sellers and are shown only as context.">
                Items
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.payee}>
                <td className="board-rank">{index + 1}</td>
                <td>
                  <span className="board-seller" title={row.payee}>
                    {shortPayee(row.payee)}
                  </span>
                </td>
                <td>
                  <strong>{formatCount(row.hosts)}</strong>
                </td>
                <td className="board-dim">{formatCount(row.accepts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

import {
  AX1_PARTNER_PLACEMENT,
  partnerBazaarScope,
  partnerPlacementSentence,
  placedPartners,
} from "@/lib/ax1-partner-placement";

/**
 * The AX1 Console partners that are not x402 sellers: sport.fun and Upshot (#1577).
 *
 * The Console's llms.txt names both and says the partners live "inside Base App and Coinbase's x402 Bazaar". Only
 * the Base App half survives the evidence: the CDP discovery index has 53,519 resources and 0 contain either name,
 * so the panel links the Base App pages (and Upshot's AX1 campaign) and says plainly that neither has an x402
 * host/payee. Every figure and link comes from `ax1-partner-placement.generated.json`.
 */
export function Ax1PartnerPlacementPanel() {
  const bazaar = partnerBazaarScope();
  return (
    <section className="bs-section" aria-labelledby="partner-placement" data-partner-placement>
      <h2 id="partner-placement">AX1 Console partners that are not x402 sellers</h2>
      <p className="bs-prose" data-partner-placement-intro>
        The AX1 Console&apos;s partner list names sport.fun and Upshot among its partner apps. They live in
        {" "}Base App as mini apps, with no x402 host/payee in our census or board — a mini-app listing is not an
        x402 seller listing, and neither is a Console campaign.
      </p>
      <div className="board-table-wrap">
        <table className="board-table bs-partner-placement-table">
          <thead>
            <tr>
              <th scope="col">Console partner</th>
              <th scope="col">Where it lives</th>
              <th scope="col">AX1 campaign</th>
              <th scope="col">x402 status</th>
            </tr>
          </thead>
          <tbody>
            {placedPartners.map((partner) => (
              <tr key={partner.name} data-partner-placement-row={partner.name}>
                <td data-label="Console partner">
                  <strong>{partner.name}</strong>
                </td>
                <td data-label="Where it lives">
                  {partner.placement.baseAppUrls.map((url, index) => (
                    <span key={url}>
                      {index > 0 ? " · " : ""}
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        {url.replace(/^https:\/\//, "")}
                      </a>
                    </span>
                  ))}
                </td>
                <td data-label="AX1 campaign">
                  {partner.placement.campaignUrl ? (
                    <a href={partner.placement.campaignUrl} target="_blank" rel="noopener noreferrer">
                      {partner.placement.campaignName ?? partner.placement.campaignUrl} — {partner.placement.campaignUrl.replace(/^https:\/\//, "")}
                    </a>
                  ) : (
                    "none"
                  )}
                </td>
                <td data-label="x402 status" data-partner-x402-status={partner.name}>
                  {partner.placement.x402Host === null && partner.placement.x402Payee === null
                    ? "no x402 host/payee"
                    : "host/payee recorded"}{" "}
                  · {partner.placement.x402BazaarListed ? "in Coinbase's x402 Bazaar" : "not in Coinbase's x402 Bazaar"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bs-prose" data-partner-placement-bazaar>
        <strong>Why &ldquo;not in the Bazaar&rdquo; is a measured sentence:</strong> we read every page of the public CDP
        x402 discovery index at{" "}
        <a href={bazaar.url} target="_blank" rel="noopener noreferrer">
          {bazaar.url.replace(/^https:\/\//, "")}
        </a>{" "}
        on {bazaar.readAt}: <strong>{bazaar.totalResources.toLocaleString("en-US")} resources</strong>, and{" "}
        <strong>{bazaar.partnerMatches}</strong> of them contain {bazaar.names.join(" or ")}. {bazaar.note}
      </p>
      <ul className="bs-prose" data-partner-placement-sentences>
        {placedPartners.map((partner) => (
          <li key={partner.name}>{partnerPlacementSentence(partner)}</li>
        ))}
      </ul>
      <p className="bs-prose" data-partner-placement-source>
        Quoted from{" "}
        <a href={AX1_PARTNER_PLACEMENT.console.llms} target="_blank" rel="noopener noreferrer">
          {AX1_PARTNER_PLACEMENT.console.llms.replace(/^https:\/\//, "")}
        </a>{" "}
        (read {AX1_PARTNER_PLACEMENT.console.readAt}): &ldquo;{AX1_PARTNER_PLACEMENT.console.partnerListQuote}&rdquo;.
        The x402-Bazaar half of that sentence is not supported for these two names. Copied from{" "}
        {AX1_PARTNER_PLACEMENT.source.map((entry, index) => (
          <span key={entry.path}>
            {index > 0 ? " · " : ""}
            <code className="bs-code-inline">{entry.path.split("/").slice(-1)[0]}</code> ({entry.at}, sha256{" "}
            {entry.sha256.slice(0, 12)})
          </span>
        ))}
        .
      </p>
    </section>
  );
}

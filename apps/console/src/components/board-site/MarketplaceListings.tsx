import { formatListingPrice, formatNetwork, shortPayee, type MarketListing } from "@/lib/marketplace";

/**
 * The marketplace directory rows (#1172).
 *
 * Every row carries the three things a buyer needs before signing — the resource and its price from
 * the live 402, the seller's own payee who receives the payment, and the three discovery files with
 * whether each published, states a price and names a payee. The row states who takes the money in
 * words, not just an address.
 */
export function MarketplaceListings({ listings }: { listings: MarketListing[] }) {
  if (listings.length === 0) {
    return (
      <p className="bs-callout">
        No resources are listed yet. A resource appears here after its seller submits a host and our probe answers a
        live x402 402 with a resolvable payee.
      </p>
    );
  }

  return (
    <ul className="bs-market-list">
      {listings.map((listing) => (
        <li className="bs-market-listing" key={`${listing.host}-${listing.resource}`}>
          <div className="bs-market-head">
            <div className="bs-market-id">
              <a className="bs-market-host" href={listing.resource} target="_blank" rel="noopener noreferrer">
                {listing.host}
              </a>
              <p className="bs-market-resource">
                <code>{listing.resource}</code>
              </p>
            </div>
            <p className="bs-market-price">{formatListingPrice(listing.priceUsd)}</p>
          </div>

          <dl className="bs-market-facts">
            <div>
              <dt>Who takes the money</dt>
              <dd>
                <strong>{listing.custody.whoTakesTheMoney}</strong>
                <a
                  className="bs-market-payee"
                  href={`https://basescan.org/address/${listing.payee}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <code>{listing.payee}</code>
                </a>
                <span className="bs-market-payee-note">
                  Paid directly over x402; 402board takes no custody, no escrow and no float.
                </span>
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>{formatNetwork(listing.network)}</dd>
            </div>
            <div>
              <dt>Probed</dt>
              <dd>
                {listing.probedAt.replace("T", " ").slice(0, 19)} UTC · {listing.challengeBytes} B challenge
              </dd>
            </div>
          </dl>

          <div className="bs-market-discovery">
            <h3>Discovery files</h3>
            <ul>
              {listing.discovery.map((file) => (
                <li key={file.id} className="bs-market-file">
                  {file.published ? (
                    <a href={file.url} target="_blank" rel="noopener noreferrer">
                      {file.label}
                    </a>
                  ) : (
                    <span>{file.label}</span>
                  )}
                  <span className="bs-market-file-fact">
                    {file.published
                      ? `found${file.status ? ` HTTP ${file.status}` : ""} · ${
                          file.statesPrice ? "states a price" : "states no price"
                        } · ${
                          file.statesPayee ? `names payee ${shortPayee(file.statesPayee)}` : "names no payee"
                        }`
                      : `not published${file.status ? ` (HTTP ${file.status})` : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <p className="bs-market-call">
            <strong>Call it:</strong>{" "}
            <code>curl -i {listing.resource}</code> returns the 402 challenge; pay the payee above with any x402
            client and retry. The payment goes to the seller&apos;s own address.
          </p>
        </li>
      ))}
    </ul>
  );
}

import Link from "next/link";
import {
  OPERATOR_FLEETS,
  fleetCountSentence,
  fleetLabel,
  fleetNotSellersSentence,
  fleetTotalSentence,
  formatOperatorCount,
  type OperatorFleet,
  type OperatorFleetsSnapshot,
} from "@/lib/operator-labels";

/**
 * The Vercel payee-fleet panel (#1683).
 *
 * One payee = one seller. The 19 non-mint Vercel payee fleets hold 63 host listings — 19 sellers
 * and 63 host listings, not 63 sellers. Each row is one seller; its hosts stay host-listing rows
 * under that seller, and a fleet's host count is never printed as its seller count.
 */
export function PayeeFleetPanel({
  fleets = OPERATOR_FLEETS.fleets,
  totals = OPERATOR_FLEETS.totals,
  counting = OPERATOR_FLEETS.counting,
}: {
  fleets?: readonly OperatorFleet[];
  totals?: OperatorFleetsSnapshot["totals"];
  counting?: OperatorFleetsSnapshot["counting"];
}) {
  const shapes = totals.shapes ?? {};
  const sellers = formatOperatorCount(totals.sellers);
  const hostListings = formatOperatorCount(totals.hostListings);
  const fleetCount = formatOperatorCount(totals.fleets);
  const censusTenants = formatOperatorCount(counting.censusOperatorTenants);
  const sweepDate = OPERATOR_FLEETS.source.sweep1214?.date ?? "";
  const measuredDate = OPERATOR_FLEETS.date;
  return (
    <section
      className="bs-section"
      id="payee-fleets"
      aria-labelledby="payee-fleets-heading"
      data-payee-fleets
      data-fleet-count={totals.fleets}
      data-seller-count={totals.sellers}
      data-host-listings={totals.hostListings}
    >
      <h2 id="payee-fleets-heading">
        Vercel payee fleets — {sellers} sellers / {hostListings} host listings
      </h2>
      <p className="bs-fleet-summary" data-fleet-total-summary>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-total-sellers>{sellers}</span> sellers
          </strong>
        </span>
        <span className="bs-fleet-sep" aria-hidden="true">
          /
        </span>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-total-host-listings>{hostListings}</span> host listings
          </strong>
        </span>
        <span className="bs-fleet-sep" aria-hidden="true">
          ·
        </span>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-total-fleets>{fleetCount}</span> payee fleets
          </strong>
        </span>
      </p>
      <p className="bs-prose" data-fleet-total-note>
        {fleetTotalSentence(totals)} {censusTenants} census hostname-tenants are {hostListings} host listings on{" "}
        {fleetCount} payees — {sellers} sellers, not {hostListings} sellers.
      </p>
      <p className="bs-callout" data-fleet-total-units>
        <strong>
          One payee = one seller, not {hostListings} sellers.
        </strong>{" "}
        A fleet&apos;s host count is its host listings on one payee, never its seller count. The census operator count
        would call these {censusTenants} hostname-tenants; as sellers they are {sellers}.
      </p>
      <dl className="bs-kv bs-fleet-kv" data-fleet-shapes>
        <div>
          <dt>resources[]</dt>
          <dd>
            <strong>{formatOperatorCount(shapes.resources ?? 0)} hosts</strong> publish <code>resources[]</code> (across
            13 fleets, including mixed resources[] ×9 + no manifest ×1 on 0xea8b… and resources[] ×1 + no manifest ×1 on
            0x4e05…).
          </dd>
        </div>
        <div>
          <dt>no x402 manifest</dt>
          <dd>
            <strong>{formatOperatorCount(shapes["no-manifest"] ?? 0)} hosts</strong> publish no x402 manifest (across 6
            fleets; 8 of them still serve <code>/llms.txt</code> or <code>/openapi.json</code> 200).
          </dd>
        </div>
        <div>
          <dt>services[]</dt>
          <dd>
            <strong>{formatOperatorCount(shapes.services ?? 0)} hosts</strong> publish <code>services[]</code> with 3
            entries each and <code>payment_status: not_enabled</code> — <code>x402-sand</code> and{" "}
            <code>x402-etf-macro-intelligence</code> on payee <code>0xc93f8449…</code>; the mint&apos;s one-service shape
            stays its own.
          </dd>
        </div>
        <div>
          <dt>402 wall</dt>
          <dd>
            <strong>{formatOperatorCount(shapes["402"] ?? 0)} hosts</strong> sit behind a host-level 402 wall
            (402-walled): <code>deal-radar-x402</code> and <code>solana-wallet-intel-phi</code> on the Solana payee{" "}
            <code>hd1ryr…</code> answer 402 on all four discovery files and the root.
          </dd>
        </div>
      </dl>
      <h3>Fleets grouped by payee ({fleetCount})</h3>
      <p className="bs-prose">
        Every row is one payee = one seller. Its host listings stay rows under that one seller; {hostListings} hosts are{" "}
        {hostListings} host listings, not {hostListings} sellers.
      </p>
      <div className="bs-fleet-table-wrap">
        <table className="bs-evidence bs-fleet-table" data-payee-fleet-table>
          <thead>
            <tr>
              <th scope="col">Fleet payee</th>
              <th scope="col">Host listings</th>
              <th scope="col">Shape</th>
              <th scope="col">Seller</th>
            </tr>
          </thead>
          <tbody>
            {fleets.map((fleet) => {
              const hosts = fleet.hostListings ?? fleet.hosts.length;
              const sellersInFleet = fleet.sellerCount ?? 1;
              const examples = (fleet.examples ?? fleet.hosts).slice(0, 3);
              return (
                <tr
                  key={fleet.payee}
                  data-payee-fleet={fleet.payee}
                  data-fleet-host-listings={hosts}
                  data-fleet-seller-count={sellersInFleet}
                  data-fleet-shape={fleet.shapeKind}
                >
                  <td data-label="Fleet payee">
                    <Link className="bs-fleet-payee" href={`/p/${fleet.payee.toLowerCase()}`}>
                      <code>{fleet.payee}</code>
                    </Link>
                    <span className="bs-fleet-meta">{fleetLabel(fleet)}</span>
                  </td>
                  <td data-label="Host listings">
                    <strong>{formatOperatorCount(hosts)} host listings</strong>
                    <span className="bs-fleet-meta bs-fleet-hosts">
                      {examples.map((host) => (
                        <span className="bs-fleet-host" key={host}>
                          {host}
                        </span>
                      ))}
                      {hosts > examples.length ? (
                        <span className="bs-fleet-host bs-fleet-more">+{formatOperatorCount(hosts - examples.length)} more</span>
                      ) : null}
                    </span>
                  </td>
                  <td data-label="Shape">{fleet.shape}</td>
                  <td data-label="Seller">
                    <strong>
                      {sellersInFleet} seller{sellersInFleet === 1 ? "" : "s"}
                    </strong>
                    <span className="bs-fleet-meta">{fleetNotSellersSentence(fleet)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="bs-prose bs-fleet-source">
        {fleetCountSentence({ hostListings: totals.hostListings, sellerCount: totals.sellers })} across {fleetCount}{" "}
        non-mint Vercel payee fleets; groups every Vercel host in the {sweepDate} sweep by payee (≥2 hosts, minus the
        mint), manifest shapes from the {measuredDate} one-pass probe (R627). Sweep EVM accepts carry only each
        fleet&apos;s payee; 2 hosts are absent from the 12-19 sweep.
      </p>
    </section>
  );
}

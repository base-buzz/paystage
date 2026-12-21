import {
  OPERATOR_LABELS,
  fleetCountSentence,
  formatOperatorCount,
  notSellersSentence,
  operatorClusterLabel,
  operatorSetEntries,
  type OperatorCluster,
} from "@/lib/operator-labels";

/**
 * The operator / cluster card on a payee card (#1658).
 *
 * A payee can hold many host listings and still be one seller: the seller count is distinct payees.
 * The card prints the operator label, the fleet count as "84 hosts / 1 seller", the three dated set
 * sizes (sweep 84, census 81, manifests 80) and every host listing as a row under that one seller.
 */
export function OperatorClusterCard({
  cluster,
  hostListings = cluster.hosts,
}: {
  cluster: OperatorCluster;
  hostListings?: readonly string[];
}) {
  const sets = operatorSetEntries(cluster);
  const hostCount = hostListings.length;
  const sellerCount = cluster.sellerCount ?? 1;
  const notSellers = cluster.counting?.notSellers ?? "80";
  return (
    <section
      className="bs-section bs-fleet"
      aria-labelledby="operator-cluster-heading"
      data-operator-cluster={cluster.payee}
      data-seller-count={sellerCount}
      data-host-listings={hostCount}
    >
      <h2 id="operator-cluster-heading">Operator and fleet</h2>
      <p className="bs-prose" data-operator-label>
        <strong>{operatorClusterLabel(cluster)}</strong> operates this payee —{" "}
        {formatOperatorCount(hostCount)} host listings on one payee, so one seller by distinct payee.
      </p>
      <p className="bs-fleet-summary" data-operator-fleet-count>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-hosts>{formatOperatorCount(hostCount)}</span> hosts
          </strong>
        </span>
        <span className="bs-fleet-sep" aria-hidden="true">
          /
        </span>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-seller>{sellerCount}</span> seller{sellerCount === 1 ? "" : "s"}
          </strong>
        </span>
      </p>
      <p className="bs-fleet-dates" data-operator-sets>
        {sets.map((set, index) => (
          <span key={set.key}>
            {index > 0 ? " · " : null}
            <span data-cluster-set={set.key} data-set-date={set.date} data-set-total={set.total}>
              {set.text}
            </span>
          </span>
        ))}
      </p>
      <p className="bs-callout bs-fleet-units" data-operator-not-sellers>
        <strong>
          One seller, not {notSellers} sellers.
        </strong>{" "}
        {notSellersSentence(cluster)}
      </p>
      <dl className="bs-kv bs-fleet-kv">
        <div>
          <dt>Operator</dt>
          <dd>
            <strong data-operator-name>{operatorClusterLabel(cluster)}</strong> ·{" "}
            <a href={`https://${cluster.sites[0]}`} target="_blank" rel="noopener noreferrer">
              {cluster.sites[0]}
            </a>{" "}
            /{" "}
            <a href={`https://${cluster.sites[1]}`} target="_blank" rel="noopener noreferrer">
              {cluster.sites[1]}
            </a>
          </dd>
        </div>
        <div>
          <dt>Counting unit</dt>
          <dd>
            <strong>{fleetCountSentence(cluster)}</strong> — sellers are distinct payees; a host
            listing is not a seller.
          </dd>
        </div>
        <div>
          <dt>Set sizes</dt>
          <dd data-operator-set-detail>
            {sets.map((set, index) => (
              <span key={set.key}>
                {index > 0 ? " · " : null}
                <strong>
                  {set.label} {formatOperatorCount(set.total)}
                </strong>{" "}
                ({set.breakdown})
              </span>
            ))}
          </dd>
        </div>
      </dl>
      <h3>Host listings ({formatOperatorCount(hostCount)})</h3>
      <p className="bs-prose">
        Every host listing on this payee, kept as a row under the one seller. A host listing is a challenge read, not
        a payment and not a separate seller.
      </p>
      <div className="bs-fleet-table-wrap">
        <table className="bs-evidence bs-fleet-table" data-operator-host-listings>
          <thead>
            <tr>
              <th scope="col">Host listing</th>
              <th scope="col">Set</th>
            </tr>
          </thead>
          <tbody>
            {hostListings.map((host) => (
              <tr key={host} data-host-listing={host}>
                <td data-label="Host listing">
                  <code>{host}</code>
                </td>
                <td data-label="Set">12-14 sweep</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bs-prose bs-fleet-source">
        Sets dated {cluster.sets.sweep1214.date}, {cluster.sets.census1215.date} and {cluster.sets.manifests1218.date} ·
        measured {OPERATOR_LABELS.date}. <a href="/method">How the board measures a seller →</a>
      </p>
    </section>
  );
}

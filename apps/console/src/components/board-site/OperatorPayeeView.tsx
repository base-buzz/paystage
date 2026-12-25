import { MARKET, MARKET_NOTE, type MarketListing } from "@/lib/listings";
import { OPERATOR_RULE_DISCLOSURE, operatorOf } from "@/lib/market-operators";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

/**
 * Build a map from host (lower-cased) to endpoint count, from the committed provider
 * resources artefact. Only observatory providers are in this map; hosts not in the
 * observatory have no resource count and contribute 0.
 */
function providerResourceMap(): Map<string, number> {
  const map = new Map<string, number>();
  for (const provider of PROVIDER_RESOURCES.providers) {
    const host = provider.host.toLowerCase();
    map.set(host, provider.endpointCount ?? 0);
  }
  return map;
}

/**
 * Sum endpoint counts across every known provider host that belongs to an operator
 * (registrable domain). Hosts not in the provider resource map contribute 0.
 */
function resourcesForOperator(
  operator: string,
  resourceMap: Map<string, number>,
  allHosts: string[],
): number {
  return allHosts.reduce((total, host) => {
    const op = operatorOf(host);
    return op === operator ? total + (resourceMap.get(host) ?? 0) : total;
  }, 0);
}

/**
 * The operator / payee view: one row per operator cluster, ranked by host count.
 *
 * Each row names the operator (registrable domain), the number of host listings that
 * collapse to it, the total CDP resources across those hosts, and the de-duplicated
 * payee-cluster income from `payee-clusters.generated.json`.
 *
 * Income is the payee's own 7-day inflow, counted once per cluster — never the host
 * count times any host's figure. The warning below the table states this explicitly.
 */
export function OperatorPayeeView() {
  const resourceMap = providerResourceMap();

  /**
   * Re-derive the full host list for each operator from the listings snapshot, so the
   * resource count is summed over every host that belongs to that operator — not just
   * the observatory providers that happen to be in `provider-resources.generated.json`.
   */
  const hostsByOperator = new Map<string, string[]>();
  for (const listing of MARKET.listings) {
    const host = listing.host?.toLowerCase();
    if (!host) continue;
    const op = operatorOf(host);
    const existing = hostsByOperator.get(op) ?? [];
    if (!existing.includes(host)) existing.push(host);
    hostsByOperator.set(op, existing);
  }

  return (
    <section className="board-section" aria-labelledby="operator-payee-heading" data-operator-payee-view>
      <div className="board-section-head">
        <h2 id="operator-payee-heading">Operators and payees</h2>
        <span className="board-section-sub">one row per operator cluster · ranked by host count</span>
      </div>

      <p className="board-note" data-operator-payee-method>
        Each row is an operator cluster — the registrable domain that groups host listings
        sharing one payee. The host count is the number of listings that collapse to that
        operator under the rule below. CDP resources are the observatory&apos;s endpoint count
        summed across every host listing in that operator. Income is the payee cluster&apos;s
        de-duplicated 7-day USDC inflow from{" "}
        <a href="/market/payees">the payee market</a>, counted once — not one figure per host.
      </p>

      <p className="board-note" data-operator-rule>
        <strong>Operator rule.</strong> {OPERATOR_RULE_DISCLOSURE}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-operator-payee-table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col" title="The operator: a registrable domain derived from each host listing.">
                Operator
              </th>
              <th scope="col" title="Host listings that collapse to this operator under the operator rule.">
                Host listings
              </th>
              <th scope="col" title="Total CDP resources (observatory endpoint count) across all host listings in this operator.">
                CDP resources
              </th>
              <th scope="col" title="The payee cluster's de-duplicated 7-day USDC inflow. Counted once per payee — not the host count times any host's figure." data-network-coverage="board.income">
                Payee income 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {PAYEE_CLUSTERS.hostFleets.map((row) => {
              const operator = row.label;
              const hosts = hostsByOperator.get(operator.toLowerCase()) ?? [];
              const resources = resourcesForOperator(operator.toLowerCase(), resourceMap, hosts);
              return (
                <tr key={operator} data-operator-row={operator}>
                  <td className="board-rank">{row.rank}</td>
                  <td className="board-dim">
                    <strong>{operator}</strong>
                  </td>
                  <td className="board-num" data-operator-host-count>
                    {count(row.hosts)}
                  </td>
                  <td className="board-num" data-operator-resource-count>
                    {resources > 0 ? count(resources) : "not in observatory"}
                  </td>
                  <td className="board-num" data-operator-income data-network-coverage="board.income">
                    {usd.format(row.incomeUsd)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="board-note" data-income-repeat-sentence>
        <strong>Income is per payee cluster, not per host.</strong> {INCOME_REPEAT_WARNING}
      </p>

      <p className="board-note">{MARKET_NOTE}</p>
    </section>
  );
}

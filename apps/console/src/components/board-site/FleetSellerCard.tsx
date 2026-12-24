import Link from "next/link";
import {
  dedicatedHostLabel,
  fleetSampleProducts,
  formatFleetCount,
  gatewayPathLabel,
  type FleetProduct,
  type FleetSeller,
} from "@/lib/fleet-sellers";
import { FLEET_ENDPOINT_EXPANSION } from "@/lib/fleet-endpoint-expansion";

/**
 * The fleet card on a seller page (#1351).
 *
 * Products and hosts are two units and two dated lists. The fleet's self-reported product
 * count sits beside our census's host count without comparing them as if they measured the
 * same thing. A product at a gateway path is labelled as a path on that host, not a host;
 * a product with no dedicated host says so and is not counted as a host.
 */
export function FleetSellerCard({ fleet }: { fleet: FleetSeller }) {
  const { fleetClaim, census } = fleet;
  const samples = fleetSampleProducts(fleet);
  const ownWithDedicated = census.ownHostProductsWithDedicatedHost ?? fleetClaim.ownHostProducts;
  const expansion = FLEET_ENDPOINT_EXPANSION;
  const llmModels = expansion.modelCounts.llmmodels;
  const mentorRule = expansion.expansion.rules.find((rule) => rule.product === "mentor");
  const llmModelsRule = expansion.expansion.rules.find((rule) => rule.product === "llmmodels");
  const syncHours = llmModelsRule?.syncHours ?? 6;

  return (
    <section className="bs-section bs-fleet" aria-labelledby="fleet-heading" data-fleet-section>
      <h2 id="fleet-heading">Products and hosts</h2>
      <p className="bs-fleet-summary" data-fleet-summary>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-products>{formatFleetCount(fleetClaim.products)}</span> products
          </strong>
        </span>
        <span className="bs-fleet-sep" aria-hidden="true">
          ·
        </span>
        <span className="bs-fleet-count">
          <strong>
            <span data-fleet-hosts>{formatFleetCount(census.hosts)}</span> hosts
          </strong>
        </span>
        <span className="bs-fleet-sep" aria-hidden="true">
          ·
        </span>
        <span className="bs-fleet-endpoint-lines">
          <strong>
            <span data-fleet-endpoint-lines>{formatFleetCount(fleetClaim.endpoints)}</span> documented endpoint lines
          </strong>
        </span>
      </p>
      <p className="bs-fleet-dates">
        <span data-fleet-claim-dated>
          {fleetClaim.label}: {fleetClaim.measuredOn}
        </span>{" "}
        ·{" "}
        <span data-fleet-census-dated>
          {census.label}: {census.measuredOn}
        </span>
      </p>

      <p className="bs-callout bs-fleet-expansion" data-fleet-expansion>
        <strong>
          {formatFleetCount(fleetClaim.endpoints)} documented endpoint lines
        </strong>{" "}
        expand to{" "}
        <strong>
          <span data-fleet-concrete-paths>{formatFleetCount(expansion.expansion.concretePaths)}</span> concrete paths
        </strong>{" "}
        at <time data-fleet-expansion-date dateTime={expansion.measuredOn}>{expansion.measuredOn}</time> using the{" "}
        <span data-fleet-model-count>{llmModels}</span>-model input — llmmodels <code>/v1/models</code> read{" "}
        <time dateTime={expansion.readAt}>{expansion.readAt}</time> (synced every {syncHours}h).{" "}
        {formatFleetCount(expansion.catalog.nonTemplateLines)} non-template lines plus{" "}
        {formatFleetCount(expansion.catalog.parameterisedTemplateLines)} parameterised template lines are counted once
        each ({formatFleetCount(expansion.expansion.linesCountedOnce)} lines), and the{" "}
        {formatFleetCount(expansion.catalog.enumerableTemplateLines)} enumerable templates expand to mentor{" "}
        {formatFleetCount(mentorRule?.concretePaths ?? 0)} + llmmodels {formatFleetCount(llmModels)} + llmmedia{" "}
        {formatFleetCount(expansion.modelCounts.llmmedia)} + venicechat{" "}
        {formatFleetCount(expansion.modelCounts.venicechat)} ={" "}
        {formatFleetCount(expansion.expansion.expansionPaths)} paths. A template line is one endpoint line the way every
        other seller&apos;s parameterised path is one endpoint;{" "}
        {formatFleetCount(expansion.expansion.concretePaths)} concrete paths is a dated derived figure, not a static
        market count.{" "}
        {expansion.expansion.parameterisedExamples.map((example, index) => (
          <span key={example.line} data-fleet-parameterised-example={example.line}>
            {index === 0 ? "Counted once, not expanded: " : " · "}
            <code>{example.line}</code> ({formatFleetCount(example.endpointLines)} endpoint line
            {example.endpointLines === 1 ? "" : "s"})
          </span>
        ))}{". "}
        <Link href="/method#fleet-endpoint-lines">How the fleet count is derived →</Link>
      </p>

      <p className="bs-callout bs-fleet-units">
        <strong>Two units, two counts.</strong> Products and hosts are different units: a product at a gateway path is a
        path on that host, not a host of its own, and a product with no dedicated host is not counted as a host. The
        fleet&apos;s self-reported product count is the fleet&apos;s own claim, shown beside our census&apos;s host
        count; neither is a verdict that the fleet is bigger or smaller.
      </p>

      <dl className="bs-kv bs-fleet-kv">
        <div>
          <dt>{fleetClaim.label}</dt>
          <dd>
            <strong>{formatFleetCount(fleetClaim.products)} products</strong> ·{" "}
            {formatFleetCount(fleetClaim.endpoints)} documented endpoint lines ·{" "}
            {formatFleetCount(fleetClaim.documentedHosts)} documented hosts. {formatFleetCount(fleetClaim.gatewayProducts)} products sit at a path on{" "}
            <code>{fleetClaim.gatewayHost}</code> (one host, not {formatFleetCount(fleetClaim.gatewayProducts)} hosts);
            {" "}
            {formatFleetCount(fleetClaim.ownHostProducts)} products are served on their own host. Source:{" "}
            <a href={fleetClaim.url} target="_blank" rel="noopener noreferrer">
              {fleetClaim.source}
            </a>{" "}
            pushed <time dateTime={fleetClaim.pushedAt}>{fleetClaim.pushedAt.slice(0, 10)}</time> (measured{" "}
            {fleetClaim.measuredOn}); &ldquo;{fleetClaim.description}&rdquo;.
          </dd>
        </div>
        <div>
          <dt>{census.label}</dt>
          <dd>
            <strong>{formatFleetCount(census.hosts)} hosts</strong> · {formatFleetCount(census.endpoints)} endpoints ·
            measured {census.measuredOn} (probed {census.probedAt}). {formatFleetCount(census.productNamedHosts)}{" "}
            hosts are named after a product, the gateway <code>{census.gatewayHost}</code> carries{" "}
            {formatFleetCount(census.gatewayEndpoints)} endpoints, and{" "}
            {formatFleetCount(census.censusOnlyHosts.length)} further census hosts are not product names (
            {census.censusOnlyHosts.join(", ")}). Source: <code>{census.source}</code>.
          </dd>
        </div>
        <div>
          <dt>Dedicated hosts</dt>
          <dd>
            {formatFleetCount(census.productsWithDedicatedHost)} products have a dedicated census host:{" "}
            {formatFleetCount(ownWithDedicated)} own-host products and{" "}
            {formatFleetCount(census.gatewayProductsWithDedicatedHost)} gateway-pointed products that also have one.{" "}
            <strong>{formatFleetCount(census.productsWithoutDedicatedHost)} products have no dedicated host</strong> and
            are not counted as hosts.
          </dd>
        </div>
        <div>
          <dt>What the two counts do not agree on</dt>
          <dd>
            Documented endpoint-line counts differ from census endpoint counts on{" "}
            {formatFleetCount(census.sharedHostEndpointMismatches)} of {formatFleetCount(fleetClaim.documentedHosts)}{" "}
            shared hosts. The fleet&apos;s list counts products and its own endpoint claims; the census counts hosts and
            observatory records. They are different measurements, and neither is the other&apos;s check.
          </dd>
        </div>
      </dl>

      <h3>Products, labelled by what they are</h3>
      <p className="bs-prose">
        Showing {formatFleetCount(samples.length)} of {formatFleetCount(fleet.products.length)} products from the
        fleet&apos;s list. A gateway-path product is a path on that host, not a host; a product with no dedicated host is
        labelled that way and is not counted as a host.
      </p>
      <div className="bs-fleet-table-wrap">
        <table className="bs-evidence bs-fleet-table">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">Where it is served</th>
              <th scope="col">Dedicated host</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((product: FleetProduct) => (
              <tr key={product.name} data-fleet-product={product.servedAs}>
                <td data-label="Product">
                  <strong>{product.name}</strong>
                  <br />
                  <span className="bs-fleet-meta">
                    {product.category ?? "uncategorised"} · {formatFleetCount(product.endpoints)} documented endpoint
                    line{product.endpoints === 1 ? "" : "s"}
                  </span>
                </td>
                <td data-label="Where it is served">
                  <span className="bs-fleet-served">
                    {product.servedAs === "gateway-path" ? (
                      <>
                        <span className="bs-fleet-badge">gateway path</span>
                        <code>{gatewayPathLabel(product)}</code>
                      </>
                    ) : (
                      <>
                        <span className="bs-fleet-badge">own host</span>
                        <code>{product.host}</code>
                      </>
                    )}
                  </span>
                </td>
                <td data-label="Dedicated host">
                  {product.dedicatedHost ? (
                    <code>{dedicatedHostLabel(product)}</code>
                  ) : (
                    <span className="bs-fleet-meta">{dedicatedHostLabel(product)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bs-prose bs-fleet-endpoints-link" data-fleet-endpoints-link>
        <Link href="/endpoints">
          All {formatFleetCount(fleet.products.length)} products and their documented endpoints, labelled from what each
          endpoint answered — free, paid or missing →
        </Link>
      </p>
      <p className="bs-prose bs-fleet-source">
        Fleet list dated {fleetClaim.measuredOn} (pushed {fleetClaim.pushedAt.slice(0, 10)}); census dated{" "}
        {census.measuredOn}. <Link href="/method">How the board measures a seller →</Link>
      </p>
    </section>
  );
}

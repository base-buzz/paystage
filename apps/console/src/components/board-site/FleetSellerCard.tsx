import Link from "next/link";
import {
  dedicatedHostLabel,
  fleetSampleProducts,
  formatFleetCount,
  gatewayPathLabel,
  type FleetProduct,
  type FleetSeller,
} from "@/lib/fleet-sellers";
import { FLEET_ENDPOINT_EXPANSION, fleetModelRouteSummary, modelRouteDifference, modelRoutePrice } from "@/lib/fleet-endpoint-expansion";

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
  // #1625: the per-model routes carry their live 402 probe. The board prints the 402 amount,
  // never the `/v1/models` list price, and marks the routes that differ or name another model.
  const modelProbe = expansion.modelProbe;
  const modelSummary = fleetModelRouteSummary();
  const amountDifferenceRoutes = expansion.modelRoutes.filter((route) => route.amountDiffers);
  const misnamedRoutes = expansion.modelRoutes.filter((route) => !route.descriptionMatchesRequest);
  const probeProducts = Object.keys(modelSummary.byProduct);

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

      <section className="bs-fleet-model-probe" aria-labelledby="fleet-model-probe-heading" data-fleet-model-probe>
        <h3 id="fleet-model-probe-heading">The per-model routes: the live 402 quote, not the list price</h3>
        <p className="bs-callout" data-fleet-model-probe-summary>
          <strong>
            <span data-fleet-model-routes>{modelSummary.routes}</span> per-model routes probed
          </strong>{" "}
          on <time data-fleet-model-probe-date dateTime={modelProbe.probedAt}>{modelProbe.probedAt}</time> by POSTing{" "}
          <code>{"{}"}</code> once each: <span data-fleet-model-probe-402>{modelSummary.answer402}</span> answered{" "}
          <strong>402</strong> with a decodable x402 v2 <code>PAYMENT-REQUIRED</code> header and the requested URL as the
          resource. <span data-fleet-model-probe-matched>{modelSummary.amountMatchesList}</span> of the 402 amounts equal
          the <code>/v1/models</code> list price;{" "}
          <strong>
            <span data-fleet-model-probe-differing>{modelSummary.amountDiffers}</span> differ
          </strong>{" "}
          and are listed below. <span data-fleet-model-probe-misnamed>{modelSummary.namesAnotherModel}</span> name another model
          in the 402 description and are marked. The fleet README calls the HTTP 402 amount &ldquo;the authoritative
          exact quote&rdquo;, so this card shows the 402 amount and never the list price where the two differ. This is a
          routing data error, not a claim that the seller is dishonest: {modelSummary.amountMatchesList} of{" "}
          {modelSummary.routes} amounts match and {modelProbe.descriptionNamesRequestedModel} of {modelSummary.routes}{" "}
          name the requested model.
        </p>
        <p className="bs-fleet-dates" data-fleet-model-count-read>
          Model count input: <strong>{llmModels}</strong> llmmodels models read at{" "}
          <time dateTime={expansion.readAt}>{expansion.readAt}</time> — a dated read, not a stored constant (the list
          moved 456 → 457 within 9 hours, so this number is only true of its read time).
        </p>
        <dl className="bs-kv bs-fleet-kv" data-fleet-model-probe-products>
          {probeProducts.map((product) => {
            const row = modelSummary.byProduct[product];
            const detail = modelProbe.byProduct[product];
            return (
              <div key={product} data-fleet-model-product={product}>
                <dt>
                  <code>{product}</code>
                </dt>
                <dd>
                  <strong>{row.routes} routes</strong> · {detail?.answer402 ?? row.routes} answer 402 ·{" "}
                  {row.amountDiffers} amount{row.amountDiffers === 1 ? "" : "s"} differ from the list ·{" "}
                  {row.namesAnotherModel} name another model
                </dd>
              </div>
            );
          })}
        </dl>
        <div className="bs-fleet-table-wrap">
          <table className="bs-evidence bs-fleet-table" data-fleet-model-table>
            <caption className="bs-fleet-meta">
              Every per-model route, its 402 probe date and the amount the 402 quotes. The price column is the 402
              amount; where it differs from the list price the row says so.
            </caption>
            <thead>
              <tr>
                <th scope="col">Route</th>
                <th scope="col">402 price</th>
                <th scope="col">Probed</th>
                <th scope="col">The 402&apos;s model</th>
              </tr>
            </thead>
            <tbody>
              {expansion.modelRoutes.map((route) => {
                const price = modelRoutePrice(route);
                return (
                  <tr
                    key={`${route.product}:${route.endpoint}`}
                    data-fleet-model-route={route.endpoint}
                    data-fleet-model-name={route.model}
                    data-fleet-model-probe-status={route.probeStatus}
                    data-fleet-model-probe-date={route.probeDate}
                    data-fleet-model-402-amount={route.amountUsdc}
                    data-fleet-model-amount-differs={route.amountDiffers ? "true" : "false"}
                    data-fleet-model-names-another-model={route.descriptionMatchesRequest ? "false" : "true"}
                  >
                    <td data-label="Route">
                      <code>{route.endpoint}</code>
                      <br />
                      <span className="bs-fleet-meta">{route.product}</span>
                    </td>
                    <td data-label="402 price">
                      <strong>{price.amount}</strong>
                      {price.marked ? (
                        <span className="bs-fleet-badge bs-fleet-badge-warn" data-fleet-model-price-mark>
                          differs from list
                        </span>
                      ) : (
                        <span className="bs-fleet-meta"> matches list</span>
                      )}
                    </td>
                    <td data-label="Probed">
                      <time dateTime={route.probeDate}>{route.probeDate}</time>
                      <br />
                      <span className="bs-fleet-meta">HTTP {route.probeStatus}</span>
                    </td>
                    <td data-label="The 402's model">
                      {route.descriptionModel ? <code>{route.descriptionModel}</code> : <span className="bs-fleet-meta">not named</span>}
                      {route.descriptionMatchesRequest ? null : (
                        <span className="bs-fleet-badge bs-fleet-badge-warn" data-fleet-model-name-mark>
                          names another model
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="bs-fleet-model-probe-lists">
          <h4>Amounts that differ from the list ({amountDifferenceRoutes.length})</h4>
          <ul data-fleet-model-amount-differences>
            {amountDifferenceRoutes.map((route) => (
              <li key={`amount:${route.endpoint}`} data-fleet-model-amount-difference={route.endpoint}>
                <code>{route.model}</code> {modelRouteDifference(route)}
              </li>
            ))}
          </ul>
          <h4>402 descriptions that name another model ({misnamedRoutes.length})</h4>
          <ul data-fleet-model-misnamed>
            {misnamedRoutes.map((route) => (
              <li key={`model:${route.endpoint}`} data-fleet-model-misnamed-route={route.endpoint}>
                <code>{route.model}</code> → the 402 names{" "}
                <strong>
                  <code>{route.descriptionModel}</code>
                </strong>{" "}
                ({route.amountDiffers ? "and quotes a different amount" : "amount matches the list"})
              </li>
            ))}
          </ul>
        </div>
        <p className="bs-fleet-source">
          Probe source: <code>{modelProbe.source}</code> ({modelProbe.method}). The fleet table above is read from{" "}
          <code>{modelProbe.payee}</code> on <code>{modelProbe.network}</code>. A 402 amount is a quote at probe time, not
          a settled payment.
        </p>
      </section>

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
      <p className="bs-prose bs-fleet-source">
        Fleet list dated {fleetClaim.measuredOn} (pushed {fleetClaim.pushedAt.slice(0, 10)}); census dated{" "}
        {census.measuredOn}. <Link href="/method">How the board measures a seller →</Link>
      </p>
    </section>
  );
}

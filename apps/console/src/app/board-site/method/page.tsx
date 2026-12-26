import type { Metadata } from "next";
import Link from "next/link";
import { readBoard, unavailableReason } from "@/lib/board";
import {
  ATTRIBUTION_RULE,
  BOARD_METHOD_SUMMARY,
  INDEX_UNAVAILABLE_BODY,
  STATUS,
  formatAgo,
  formatUtc,
} from "@/lib/board-model";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import {
  PAYOUT_ADDRESS_DATE,
  TOP_SHARED_ADDRESSES,
  flagLabel,
  formatPayoutUsd,
} from "@/lib/payout-address-clusters";
import { MarketCountsPanel } from "@/components/MarketCountsPanel";
import { DeadPathSection } from "@/components/board-site/DeadPathSection";
import { EnvelopeSection } from "@/components/board-site/EnvelopeCompatibility";
import { CoinbaseWalletChannelsPanel } from "@/components/board-site/CoinbaseWalletChannelsPanel";
import { DIRECTORY_UNIT_TABLE } from "@/lib/directory-units";
import { BOARD_ROUTES, ROUTE_PROVENANCE_NOTICE, ROUTE_SNAPSHOT_DATE, ROUTE_SOURCE_FILE } from "@/lib/board-routes";
import { MarketPopulationPanel } from "@/components/board-site/MarketPopulationPanel";
import { FLEET_ENDPOINT_EXPANSION } from "@/lib/fleet-endpoint-expansion";
import { formatFleetCount } from "@/lib/fleet-sellers";
import { SponsorConcentrationPanel } from "@/components/SponsorConcentrationPanel";
import { ENDPOINTS_FIELD_DEFINITION, publishedRoutesMethodSentence } from "@/lib/published-routes";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/method")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/method` — the method note, one click from every number on the site.
 *
 * The page has to do four things or the board is a chart with no argument: state the attribution rule, name the
 * populations being compared, print the exact query, and say plainly what the numbers do not mean. It reads the same
 * `readBoard()` as the board, so its coverage figures cannot disagree with the board's.
 */
export default async function MethodPage() {
  const read = await readBoard();

  return (
    <main className="board board-method-page bs-page">
      <header className="bs-page-head">
        <h1>How attribution works</h1>
        <p>
          <strong>{BOARD_METHOD_SUMMARY}.</strong> This page is the method note: the rule, the query, the populations and
          the limits. Every figure on the board is computed at request time from the query below plus the committed
          probe snapshot.
        </p>
      </header>

      <MarketCountsPanel className="bs-section market-counts-wide" />

      <SponsorConcentrationPanel />

      <section className="bs-section" aria-labelledby="first-read">
        <h2 id="first-read">What an agent reads first</h2>
        <p className="bs-prose">
          There is no single discovery file every client fetches. The first read depends on the client family, and the
          client that actually pays does not fetch a discovery file at all.
        </p>
        <div className="board-table-wrap board-method-table-wrap">
          <table className="board-table board-client-family-table" data-client-family-table>
            <thead>
              <tr>
                <th scope="col">Client family</th>
                <th scope="col">First read</th>
                <th scope="col">What it gets</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="Client family">Payment client (<code>@x402/fetch</code>)</td>
                <td data-label="First read">
                  <code>the resource URL&rsquo;s 402 challenge</code>
                </td>
                <td data-label="What it gets">scheme, network, asset, amount and payTo; it reads no discovery file</td>
              </tr>
              <tr>
                <td data-label="Client family">MCP-native crawler</td>
                <td data-label="First read">
                  <code>/.well-known/mcp.json</code>
                </td>
                <td data-label="What it gets">the server card: name and transports</td>
              </tr>
              <tr>
                <td data-label="Client family">OpenAPI tooling / API agents</td>
                <td data-label="First read">
                  <code>/openapi.json</code>
                </td>
                <td data-label="What it gets">operations and schemas, not the x402 prices</td>
              </tr>
              <tr>
                <td data-label="Client family">LLM-agent crawlers</td>
                <td data-label="First read">
                  <code>/llms.txt</code>
                </td>
                <td data-label="What it gets">prose guidance and a question-to-call map</td>
              </tr>
              <tr>
                <td data-label="Client family">x402-native indexers</td>
                <td data-label="First read">
                  <code>/.well-known/x402</code>
                </td>
                <td data-label="What it gets">the protocol-native resource and price manifest</td>
              </tr>
              <tr>
                <td data-label="Client family">Search / site crawlers</td>
                <td data-label="First read">
                  <code>/sitemap.xml</code>
                </td>
                <td data-label="What it gets">pages, not endpoints</td>
              </tr>
              <tr>
                <td data-label="Client family">Agent registries / standards completeness</td>
                <td data-label="First read">
                  <code>/.well-known/agent-registration.json</code>
                </td>
                <td data-label="What it gets">operator identity; published for completeness, not a measured discovery channel</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="bs-prose">
          <strong>The payment client reads the 402, not a discovery file.</strong> A grep of the canonical{" "}
          <code>@x402/fetch</code> distribution finds no request for <code>.well-known</code>, <code>llms.txt</code> or{" "}
          <code>openapi.json</code>: it calls the resource URL and parses the 402. The files above are for crawlers and
          agents still choosing a seller, and no single one of them is universal.
        </p>
        <p className="bs-prose">
          R344 measured four of these files on the top 20 host listings on 13 December 2026: <code>/openapi.json</code> was
          the most common, followed by <code>/llms.txt</code>, <code>/.well-known/x402</code> and{" "}
          <code>/sitemap.xml</code>. The dated <code>discovery-probe</code> snapshot now records all six, including the
          MCP card and agent registration.
        </p>
      </section>

      <section className="bs-section" aria-labelledby="rule">
        <h2 id="rule">The rule</h2>
        <p className="bs-prose">{ATTRIBUTION_RULE}</p>
        <ol className="bs-prose">
          <li>
            <strong>One settlement is one transfer.</strong> A row is a USDC <code>Transfer</code> (or an EIP-3009{" "}
            <code>AuthorizationUsed</code> that moved USDC) on Base mainnet, chain id 8453, asset{" "}
            <code>0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913</code>, with a transaction hash. Nothing without a hash is
            a settlement on this board.
          </li>
          <li>
            <strong>The payee and the price are matched to a probed seller.</strong> We attribute a transfer to the
            seller whose listed <code>payTo</code> equals the recipient, and only when the amount equals one of the
            prices that seller quoted for a probed route. A transfer to a probed seller&rsquo;s address at an amount it
            never quoted still counts as a settlement, but is shown as unattributed: we cannot tell what was bought, and
            guessing would invent a sale.
          </li>
          <li>
            <strong>No match is still a settlement.</strong> A transfer to a payee we never probed is counted, appears in
            the ticker, and cannot rank a seller we have no listing for.
          </li>
          <li>
            <strong>The windows are UTC and derived, not stored.</strong> The board and King of the Hill replay the last
            24 hours of rows from the query; the Daily Sprint starts at 00:00 UTC. No counter is persisted, so a window
            cannot be stale relative to the rows.
          </li>
        </ol>
      </section>

      {/* payout-address-attribution:start */}
      <section
        className="bs-section"
        aria-labelledby="payout-address"
        data-payout-address-attribution
        data-measured={PAYOUT_ADDRESS_DATE}
      >
        <h2 id="payout-address">The unit is the payout address</h2>
        <div className="bs-prose">
          <p>
            <strong>One address is one payee, not necessarily one seller.</strong> A single address can be a reseller
            proxy, a fleet payee or a template/zero address, so the unit of an address-level figure is the payout
            address and the label says <strong>one payee, N hosts</strong>. We never call a host a seller.
          </p>
          <p data-inflow-caveat>
            <strong>{INFLOW_LABEL}, not x402 revenue.</strong> {INFLOW_CAVEAT}. The observatory publishes no per-transfer
            transfer count for this address join, so a per-transfer average is not measured here.
          </p>
          <p>
            <strong>A shared address&rsquo;s 7-day USDC inflow is counted once, and never summed per host.</strong>{" "}
            {INCOME_REPEAT_WARNING} The
            observatory repeats one payee&rsquo;s 7-day total on every host listing that pays it, so summing those host
            rows repeats the same money. Across the addressable set the host rows total $370,431.44 while the
            addresses total $208,465.66 once — $161,965.78 (43.7%) is the same payee total repeated. The 340 shared
            addresses hold 2,031 host rows and $149,357.00 counted once (their host rows would total $311,322.77).
          </p>
          <p>
            <strong>Every address-level figure carries its coverage.</strong> The 2026-12-16 join matches{" "}
            <strong>3,937 of the 5,801</strong> host rows to <strong>2,246</strong> distinct payout addresses;{" "}
            <strong>1,864 of 5,801</strong> hosts are outside the address map (1,047 had no sweep row and 817 had no
            usable non-zero <code>payTo</code>). The map is a lower bound on payees, not a complete list of them.
          </p>
          <p>
            <strong>
              The observatory&rsquo;s <code>payoutAddressShared</code> is its own per-host boolean, not the grouping
              key and not the address set.
            </strong>{" "}
            It is false on every host of <strong>230 of the 340</strong> shared addresses (497 of the 2,031 hosts); it
            marks 107 clusters shared and 3 mixed. The grouping key is the address from the sweep&rsquo;s
            host&rarr;payTo join, so the flag cannot be the address set.
          </p>
        </div>

        <div className="board-table-wrap">
          <table className="board-table bs-payout-table">
            <caption>
              The 15 largest shared payout addresses by address-level 7-day USDC inflow in the {PAYOUT_ADDRESS_DATE} sweep
              join. Every row is one payee counted once, with the hosts that quote it.
            </caption>
            <thead>
              <tr>
                <th scope="col">Payout address</th>
                <th scope="col">One payee, N hosts</th>
                <th scope="col">{INFLOW_LABEL} 7d, counted once</th>
                <th scope="col">
                  <code>payoutAddressShared</code>
                </th>
              </tr>
            </thead>
            <tbody>
              {TOP_SHARED_ADDRESSES.map((cluster) => (
                <tr key={cluster.payTo}>
                  <td data-label="Payout address">
                    <code>{cluster.payTo}</code>
                  </td>
                  <td data-label="One payee, N hosts">
                    <strong>{cluster.hostCount} hosts</strong>
                  </td>
                  <td data-label="USDC inflow 7d, counted once">{formatPayoutUsd(cluster.income7dUsd)}</td>
                  <td data-label="payoutAddressShared">{flagLabel(cluster)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="bs-prose">
          <a href="https://402board.com/payout-address-clusters-2026-12-16.json">
            The 2026-12-16 member list — every shared payout address and its hosts
          </a>{" "}
          carries all 340 clusters with each host and the per-host flag. One address is one payee, not one company:
          counting an address once is the rule; calling it one operator is not.
        </p>
      </section>
      {/* payout-address-attribution:end */}

      <section className="bs-section" aria-labelledby="query">
        <h2 id="query">The query</h2>
        <p className="bs-prose">
          The board runs exactly this read against the <code>events</code> table our x402 call log already writes. There
          is one query and one read function for the 24-hour ranking; the seller cards read the same result rather than a
          second path. The last-hour strip above it is a separate, read-only RPC read of USDC transfers in the last 1,800
          Base blocks — not another query against this index.
        </p>
        <pre className="board-code">
          <code>GET /rest/v1/events?{read.query}</code>
        </pre>
      </section>

      <section className="bs-section" aria-labelledby="populations">
        <h2 id="populations">The populations</h2>
        <dl className="bs-kv">
          <div>
            <dt>Host listings probed</dt>
            <dd>
              {read.ok
                ? `${read.board.coverage.probedSellers} hostnames with a Base payee answered our payment challenge on ${read.board.coverage.probeDate ?? "an unrecorded date"}.`
                : "Unavailable this request — an unreadable index is not an empty one."}
            </dd>
          </div>
          <div>
            <dt>Ranked on the board</dt>
            <dd>
              Host listings with at least one attributed settlement in the last 24 hours. A row exists only when it can link
              to a transfer, which is why the board is not a directory.
            </dd>
          </div>
          <div>
            <dt>{STATUS.noSettlement}</dt>
            <dd>
              Host listings in the probe with no transfer to their listed payee in the window. This is a fact about our index.
              It does not mean the seller has no buyers, and it is not a verdict on the business.
            </dd>
          </div>
          <div>
            <dt>Outside the probe</dt>
            <dd>
              Transfers to payees no probed seller lists. They are counted as settlements and shown in the ticker, but
              they cannot rank an unlisted seller.
            </dd>
          </div>
          <div>
            <dt>Provenance</dt>
            <dd>
              Every settlement is counted by who caused it: our loadgen, our probe, an operator agent, or an unknown
              agent. The board states what a number includes, not whether its cause was worthy.
            </dd>
          </div>
        </dl>
      </section>

      <section className="bs-section" aria-labelledby="fleet-endpoint-lines" data-method-fleet-expansion>
        <h2 id="fleet-endpoint-lines">The fleet&apos;s endpoint count is documented endpoint lines</h2>
        <p className="bs-prose">
          The Kopachelli x402 fleet publishes{" "}
          <strong>
            <span data-method-endpoint-lines>{formatFleetCount(FLEET_ENDPOINT_EXPANSION.catalog.endpointLines)}</span>{" "}
            documented endpoint lines
          </strong>{" "}
          across {formatFleetCount(FLEET_ENDPOINT_EXPANSION.catalog.products)} products (catalogue generated{" "}
          <time dateTime={FLEET_ENDPOINT_EXPANSION.catalog.generatedAt}>{FLEET_ENDPOINT_EXPANSION.catalog.generatedAt}</time>
          ). A template line is one endpoint line, the way every other seller&apos;s parameterised path is one endpoint:{" "}
          <strong>
            <span data-method-concrete-paths>{formatFleetCount(FLEET_ENDPOINT_EXPANSION.expansion.concretePaths)}</span>{" "}
            concrete paths
          </strong>{" "}
          at <time data-method-expansion-date dateTime={FLEET_ENDPOINT_EXPANSION.measuredOn}>{FLEET_ENDPOINT_EXPANSION.measuredOn}</time>{" "}
          is a dated derived figure, not a static market count, using the{" "}
          <span data-method-model-count>{FLEET_ENDPOINT_EXPANSION.modelCounts.llmmodels}</span>-model input from llmmodels{" "}
          <code>/v1/models</code> read <time dateTime={FLEET_ENDPOINT_EXPANSION.readAt}>{FLEET_ENDPOINT_EXPANSION.readAt}</time>{" "}
          (the list syncs every 6h).
        </p>
        <p className="bs-prose">
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.catalog.templateLines)} lines carry a template:{" "}
          {FLEET_ENDPOINT_EXPANSION.catalog.enumerableTemplateLines} are enumerable (mentor 1 → 18, llmmodels 1 →{" "}
          {FLEET_ENDPOINT_EXPANSION.modelCounts.llmmodels}, llmmedia 1 →{" "}
          {FLEET_ENDPOINT_EXPANSION.modelCounts.llmmedia}, venicechat 1 →{" "}
          {FLEET_ENDPOINT_EXPANSION.modelCounts.venicechat}; 18 +{" "}
          {FLEET_ENDPOINT_EXPANSION.modelCounts.llmmodels} + {FLEET_ENDPOINT_EXPANSION.modelCounts.llmmedia} +{" "}
          {FLEET_ENDPOINT_EXPANSION.modelCounts.venicechat} ={" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.expansion.expansionPaths)} paths), and the other{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.catalog.parameterisedTemplateLines)} are parameterised — for example{" "}
          <code>{"GET /v1/session/{sid}"}</code> and <code>{"GET /v1/job/{id}"}</code> are instance ids and are counted once,
          not expanded. {formatFleetCount(FLEET_ENDPOINT_EXPANSION.expansion.linesCountedOnce)} lines are counted once
          each (1,158 non-template +{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.catalog.parameterisedTemplateLines)} parameterised); adding the{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.expansion.expansionPaths)} expansion paths gives{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.expansion.concretePaths)} concrete paths.
        </p>
        <p className="bs-prose" data-method-fleet-model-probe>
          The {formatFleetCount(FLEET_ENDPOINT_EXPANSION.modelProbe.routes)} per-model routes were each POSTed once with{" "}
          <code>{"{}"}</code> at <time dateTime={FLEET_ENDPOINT_EXPANSION.modelProbe.probedAt}>{FLEET_ENDPOINT_EXPANSION.modelProbe.probedAt}</time>:{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.modelProbe.answer402)} answered 402,{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.modelProbe.amountMatchesList)} 402 amounts equal the{" "}
          <code>/v1/models</code> list price and{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.modelProbe.amountDiffersFromList)} differ;{" "}
          {formatFleetCount(FLEET_ENDPOINT_EXPANSION.modelProbe.descriptionNamesAnotherModel)} name another model in the 402
          description. The board shows the 402 amount, never the list price where the two differ, and marks a route that
          names another model. The model count is the llmmodels list read at{" "}
          <time dateTime={FLEET_ENDPOINT_EXPANSION.readAt}>{FLEET_ENDPOINT_EXPANSION.readAt}</time> — a dated read, not a
          stored constant. Source: <code>{FLEET_ENDPOINT_EXPANSION.modelProbe.source}</code>.
        </p>
      </section>

      <section className="bs-section" aria-labelledby="units" data-directory-unit-table>
        <h2 id="units">The directories count different units</h2>
        <p className="bs-prose">
          Four directories, four different units — and no two of them count the same thing. Each row names the unit the
          directory publishes, links to the page it was read from, dates the read, and says what the number does and
          does not include. This is not a leaderboard: a count of tools cannot be ranked against a count of host
          listings, and a bigger number here is not a larger market.
        </p>
        <div className="board-table-wrap">
          <table className="board-table bs-unit-table">
            <thead>
              <tr>
                <th scope="col">Directory</th>
                <th scope="col">Published unit</th>
                <th scope="col">Source and date read</th>
                <th scope="col">What the number counts, and does not</th>
              </tr>
            </thead>
            <tbody>
              {DIRECTORY_UNIT_TABLE.rows.map((row) => (
                <tr
                  key={row.id}
                  data-directory-unit-row
                  data-directory-unit={row.publishedUnit}
                  data-source-url={row.sourceUrl}
                  data-date-read={row.dateRead}
                >
                  <td data-label="Directory">
                    <a href={row.homepage}>{row.directory}</a>
                  </td>
                  <td data-label="Published unit">
                    <strong>{row.publishedUnit}</strong>
                    <span className="bs-unit-figure">{row.figure}</span>
                  </td>
                  <td data-label="Source and date read">
                    <a className="bs-unit-source" href={row.sourceUrl}>
                      {row.sourceUrl}
                    </a>
                    <span className="bs-unit-date">read {row.dateRead}</span>
                  </td>
                  <td data-label="What the number counts, and does not">{row.counts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bs-section" aria-labelledby="endpoints-field">
        <h2 id="endpoints-field">
          What <code>endpoints</code> counts
        </h2>
        <p className="bs-prose" data-endpoints-definition>
          {ENDPOINTS_FIELD_DEFINITION}
        </p>
        <p className="bs-prose" data-published-routes-definition>
          {publishedRoutesMethodSentence()}
        </p>
      </section>

      <section className="bs-section" aria-labelledby="counting-units">
        <h2 id="counting-units">The three counting units</h2>
        <p className="bs-prose">
          Every count on this site names its unit in the same sentence. They are three different numbers and are never
          summed into one &ldquo;market size&rdquo;:
        </p>
        <dl className="board-vocab">
          <div>
            <dt>resource</dt>
            <dd>One advertised x402 endpoint URL. A hostname can serve many resources.</dd>
          </div>
          <div>
            <dt>host (hostname)</dt>
            <dd>
              The URL hostname a resource is served from. The observatory&apos;s <code>providers</code> field is a
              hostname count &mdash; one provider is one hostname &mdash; and one hostname can carry several payees.
            </dd>
          </div>
          <div>
            <dt>payee</dt>
            <dd>
              The lower-cased <code>payTo</code> address a 402 names. Distinct payees are the seller unit: one payee can
              appear on many hostnames.
            </dd>
          </div>
        </dl>
        <p className="bs-prose">
          A resource count is never called a seller count. The CDP discovery index carries 51,129 resources, 3,995
          hostnames and 2,929 payees; the coverage panel on the board names all three units for each source it fetches.
        </p>
      </section>

      {/* demand-units:start */}
      <section className="bs-section" aria-labelledby="demand-units" data-demand-units>
        <h2 id="demand-units">Demand units: account, call, token</h2>
        <p className="bs-prose">
          A demand figure is only as good as its unit. These are three different things and they must not be added
          together or read as one wallet count.
        </p>
        <dl className="bs-kv">
          <div>
            <dt>Registered account</dt>
            <dd>
              A free sign-up on a platform. <strong>It is not a buyer</strong> and not evidence of paid demand.
              vAPI&apos;s 2026-12-14 post claims <strong>200,000 registered accounts</strong>; that is a registration
              count, not a count of paying wallets.
            </dd>
          </div>
          <div>
            <dt>Paid call</dt>
            <dd>
              A settled x402 <strong>USDC</strong> payment to a listed API — the response carries{" "}
              <code>PAYMENT-RESPONSE</code> and the client writes a receipt; search and inspect are free.{" "}
              <strong>A paid call is not by itself demand</strong>: a count can be produced by quests or by one wallet
              repeating a cheap API. A paid-call figure carries its concentration —{" "}
              <strong>unique paying wallets</strong>, <strong>top-payer share</strong>,{" "}
              <strong>median payer spend</strong> and <strong>top-listing share</strong> — and its paid volume.
            </dd>
          </div>
          <div>
            <dt>Inference token</dt>
            <dd>
              A unit of Router model inference billed to <strong>Compute</strong> (a daily USD limit from active vAPI
              stake, treasury-funded and free to the user) or to a prepaid Router balance.{" "}
              <strong>It is not a paid Call.</strong> vAPI&apos;s <strong>1B inference tokens</strong> and 178K
              inference requests are Router usage, not x402 paid demand.
            </dd>
          </div>
        </dl>

        <div className="bs-callout">
          <p>
            <strong>The vAPI campaign as the worked example.</strong> The 2026-12-14 post claims{" "}
            <strong>200,000 registered accounts</strong>, <strong>1B inference tokens</strong> and{" "}
            <strong>+188K paid API calls</strong> in two weeks. All three are{" "}
            <strong>platform/campaign usage</strong>, not buyer demand.
          </p>
          <p>
            The Earn campaign has a <strong>1M vAPI reward pool</strong>, separate from the launch allocation (25%
            unlock, the rest linearly over six months), and no points-to-token rate, distribution formula or date is
            published. It pays points for paid-call <strong>count</strong> — monthly quests at 100, 500 or 2,000
            eligible paid Calls and badges at 10 and 50 — and{" "}
            <strong>repeated paid Calls to the same API count, also when sent from a script</strong>; calls to an API
            you listed yourself do not count.
          </p>
          <p>
            The public Call stats (2026-12-16) put the vAPI-routed subset at{" "}
            <strong>218,556 transactions / $467.77 over 30 days ($0.00214 per call)</strong>; in 7 days that is{" "}
            <strong>4.7% of Call transactions but 0.18% of volume</strong>. One listing — <strong>LI.FI</strong> at
            $0.001 — is <strong>29,517 of 69,926 vAPI-routed 7-day calls (42.2%)</strong> and 10.0% of the routed
            volume. A sample of 5,000 LI.FI settlement rows has <strong>112 payers</strong>,{" "}
            <strong>top-10 79.8% of the calls</strong>, <strong>top payer 16.2%</strong> and{" "}
            <strong>median payer spend $0.002</strong>; the public routed unique-payer count is not published (318
            LI.FI 7-day buyers is a lower bound).{" "}
            <strong>The public Call data cannot separate the 188K from Earn quest participation.</strong>
          </p>
          <p>
            <strong>A seller-milestone post must name its unit, paid volume and distinct paying buyers.</strong> A
            registered-account or inference-token count is not a demand figure, and the 1M vAPI pool plus the
            repeated-script-call rule are campaign mechanics, not a buyer measure.
          </p>
        </div>
      </section>
      {/* demand-units:end */}

      <section className="bs-section" aria-labelledby="vocabulary">
        <h2 id="vocabulary">The three status words</h2>
        <dl className="board-vocab">
          <div>
            <dt>{STATUS.verified}</dt>
            <dd>
              Our probe asked this host for a resource without paying and got a correct x402 payment challenge back.
              The date beside it is the last day that happened. It is a fact about the listing, not about sales.
            </dd>
          </div>
          <div>
            <dt>{STATUS.unverified}</dt>
            <dd>
              We could not check the host: it did not answer, or answered something we do not accept as a payment
              challenge. That is our failure, and it is not a statement that the seller has closed.
            </dd>
          </div>
          <div>
            <dt>{STATUS.noSettlement}</dt>
            <dd>
              We recorded no settlement to this seller&rsquo;s listed payee in the window. It is a fact about our index,
              not a verdict on the seller.
            </dd>
          </div>
        </dl>
      </section>


      <section className="bs-section" aria-labelledby="published-routes">
        <h2 id="published-routes">Published routes are not settlements</h2>
        <p className="bs-prose">
          <strong>Published, not live or settled.</strong> {ROUTE_PROVENANCE_NOTICE}
        </p>
        <p className="bs-prose">
          The tools atlas at <code className="bs-code-inline bs-route-nowrap">{ROUTE_SOURCE_FILE}</code> recorded{" "}
          {BOARD_ROUTES.totals.routeEntries.toLocaleString("en-US")} route entries across{" "}
          {BOARD_ROUTES.totals.originEntries.toLocaleString("en-US")} origin entries for{" "}
          {BOARD_ROUTES.totals.hosts.toLocaleString("en-US")} hostnames on {ROUTE_SNAPSHOT_DATE}. Collapsing repeated
          atlas rows leaves {BOARD_ROUTES.totals.distinctRoutes.toLocaleString("en-US")} distinct routes.{" "}
          <Link href="/routes">Search every published route →</Link>
        </p>
      </section>

      <section className="bs-section" aria-labelledby="ax1-owner-agent" data-ax1-owner-agent>
        <h2 id="ax1-owner-agent">AX1: the funding trace reads the owner→agent link; the price tier is per paying wallet</h2>
        <p className="bs-prose" data-ax1-funding-trace>
          AX1&apos;s per-wallet console pages are login-gated and there is no public API for them, so the owner wallet
          → agent wallets → each agent&apos;s K level map is not published. The owner→agent link is readable on chain
          as a funding trace: the first inbound Base USDC transfer to a paying wallet names its funder. R885 traced
          the four price groups over R658&apos;s window and found one wallet — 0x3dd6f35c…1af7, which held 186,040
          $AX1 at the window start (K3) — funded 29 of 48 wallets paying $0.0185, 12 of 14 sampled at $0.019 and
          14 of 14 sampled at $0.0195.
        </p>
        <p className="bs-prose" data-ax1-k-level-attribution>
          <strong>Funding does not set the price; the tier is per paying wallet.</strong> The same wallet also funded
          8 of 8 sampled $0.02 control wallets, so a discounted wallet is not discounted because of its funder — the
          paying wallet&apos;s own $AX1 balance sets its price tier. A K0 paying wallet in a discounted group is
          therefore not explained by its funder: R658 measured paying-wallet balances at the window start and found
          K0 wallets at each discounted price point while all $0.02 payers were K0.
        </p>
        <p className="bs-prose" data-ax1-k0-case>
          The price steps matching the Key thresholds are inferred from that data; AX1 documents the $0.02 list price
          and the weekly caps, not the discount. The mapping, funding trace and dated probes are recorded in{" "}
          <code>docs/specs/ax1-owner-agent-mapping.md</code>.
        </p>
      </section>

      <CoinbaseWalletChannelsPanel />

      <DeadPathSection />

      <EnvelopeSection />

      <section className="bs-section" aria-labelledby="not">
        <h2 id="not">What the numbers do not mean</h2>
        <ul className="bs-prose">
          <li>
            <strong>Not HTTP calls.</strong> A request that received a 402 and stayed unpaid is not a settlement. Calls
            and settlements are different measurements, and this site publishes the second.
          </li>
          <li>
            <strong>Not revenue.</strong> A settlement is the transfer, after the fact. Nothing here records what was
            ordered, delivered or owed.
          </li>
          <li>
            <strong>Not an HTLC.</strong> There is no hashlock, timelock or escrow in the number.
          </li>
          <li>
            <strong>Not complete.</strong> We index transfers we know about, to payees we have probed. A seller whose
            address is not in the probe is invisible to the ranking even if it is busy — a coverage gap, stated rather
            than filled.
          </li>
          <li>
            <strong>Not a judgement.</strong> <code>{STATUS.unverified}</code> and <code>{STATUS.noSettlement}</code> are
            facts about our instrument, never a claim that a business is failing.
          </li>
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="now">
        <h2 id="now">What the index holds right now</h2>
        {read.ok ? (
          <dl className="board-facts">
            <div>
              <dt>Settlements</dt>
              <dd>{read.board.index.settlements} rows in the index</dd>
            </div>
            <div>
              <dt>Last settlement</dt>
              <dd>
                {read.board.index.lastAt
                  ? `${formatUtc(read.board.index.lastAt)} (${formatAgo(read.board.now, read.board.index.lastAt)})`
                  : "none recorded"}
              </dd>
            </div>
            <div>
              <dt>Attributed in 24h</dt>
              <dd>
                {read.board.summary.attributed24h} of {read.board.summary.settlements24h} settlements in the window
              </dd>
            </div>
            <div>
              <dt>Provenance</dt>
              <dd>
                our loadgen {read.board.index.provenance["dev-loadgen"]} settlement{" "}
                {read.board.index.provenance["dev-loadgen"] === 1 ? "" : "s"} · our probe{" "}
                {read.board.index.provenance["our-probe"]} settlement{" "}
                {read.board.index.provenance["our-probe"] === 1 ? "" : "s"} · operator agent{" "}
                {read.board.index.provenance["operator-agent"]} settlement{" "}
                {read.board.index.provenance["operator-agent"] === 1 ? "" : "s"} · unknown agent{" "}
                {read.board.index.provenance["unknown-agent"]} settlement{" "}
                {read.board.index.provenance["unknown-agent"] === 1 ? "" : "s"}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="bs-callout">
            {INDEX_UNAVAILABLE_BODY} Reason: {unavailableReason(read.reason)}.
          </p>
        )}
      </section>

      {/* market-population:start */}
      <MarketPopulationPanel />
      {/* market-population:end */}

      <p className="board-method-links">
        <Link href="/">← back to the board</Link>
        <Link href="/x402helper">x402helper app prefixes →</Link>
        <Link href="/list">Add your project →</Link>
      </p>
    </main>
  );
}

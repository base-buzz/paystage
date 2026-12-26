import type { Metadata } from "next";
import Link from "next/link";
import {
  HANDLER_STATE_DEFINITIONS,
  HANDLER_STATE_ORDER,
  HOST_LIVENESS,
  HOST_STATE_DEFINITIONS,
  HOST_STATE_ORDER,
  NOT_A_CHALLENGE_EVIDENCE,
  NOT_A_CHALLENGE_RULE,
  SAMPLE_CLASS_DEFINITIONS,
  SAMPLE_CLASS_LABELS,
  SAMPLE_CLASS_ORDER,
  formatLivenessCount,
  handlerLabel,
  handlerProbeSentence,
  livenessSummarySentence,
  liveResourceSentence,
  manifestSampleSentence,
  mcpCatalogueSentence,
  probeDateLine,
  probedUrlSentence,
  rowsInState,
  sampleSetSentence,
  stateLabel,
  type HostState,
} from "@/lib/host-liveness";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { LivenessHostRows } from "@/components/board-site/LivenessHostRows";
import { OutageClassSection } from "@/components/board-site/OutageClassSection";
import { attachPayeeQuiet, readPayeeActivity, PAYEE_QUIET_NOTE } from "@/lib/payee-quiet";
import { PriceSourceSection } from "@/components/board-site/PriceSourceSection";
import {
  MANIFEST_PRICE,
  MANIFEST_PRICE_AGREEMENT,
  MANIFEST_PRICE_SUMMARY,
  agreementLabel,
  formatMicroUsd,
  manifestMethodLabel,
  manifestShapeLabel,
} from "@/lib/host-manifest-price";
import { MANIFEST_PRICING, pricingDisplayParts, pricingShapeLabel } from "@/lib/manifest-pricing";

export const dynamic = "force-dynamic";
// #1903: the payee-quiet flag reads the dated market_supply payee sets at request time; the liveness rows stay the dated host probe snapshot.
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/liveness")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/liveness` — the root-404 host liveness view (#1379).
 *
 * The page reads the committed, dated probe snapshot rather than probing at request time. A root 404
 * is shown as root behaviour; only a resource that answered a 402 challenge makes the host live, and
 * a discovery file with no 402 challenge is `discovery-only`. A platform 402 with no
 * PAYMENT-REQUIRED header and no payTo is not a challenge (#1519). Every row prints the URL probed.
 */
export default async function LivenessPage() {
  const record = HOST_LIVENESS;
  const activity = await readPayeeActivity();
  const summary = record.summary;
  const states = HOST_STATE_ORDER.map((state) => {
    const rows = rowsInState(state, record);
    return { state, rows, count: rows.length };
  });
  const visibleStates = states.filter((entry) => entry.count > 0);

  return (
    <main className="board bs-page bs-liveness-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the settlement board</Link> · <Link href="/method">the method</Link>
        </p>
        <h1>Host liveness: a root 404 is not a dead seller</h1>
        <p>
          The root <code>https://&lt;host&gt;/</code> returning 404 is a property of the root, not a verdict on the
          seller. This view classifies the {formatLivenessCount(summary.hosts)} hosts that recorded a root 404 on{" "}
          {record.probeDate ?? "an unrecorded date"} by whether their discovery file lists a resource that actually
          answered 402. {livenessSummarySentence(record)}
        </p>
      </header>

      <p className="bs-callout" data-probed-url>
        <strong>Probed URLs.</strong> {probedUrlSentence(record)}{" "}
        The root URL is <code>https://&lt;host&gt;/</code>, the discovery file is{" "}
        <code>https://&lt;host&gt;/.well-known/x402</code>, and each row below prints the exact URL its state was
        decided from (for a live host, a resource URL that answered a 402 challenge). No payment was made; a 402 is a
        challenge only when its PAYMENT-REQUIRED header decodes and names a payTo, and a 402 is never a sale.
      </p>

      <p className="bs-prose" data-not-a-challenge-rule>
        <strong>A 402 is not a challenge.</strong> {NOT_A_CHALLENGE_RULE} {NOT_A_CHALLENGE_EVIDENCE} The dated
        probe recorded HTTP status, not header contents, so a live row here is a 402 answer that has not been
        re-decoded against this rule; the rule is what a future probe must check.
      </p>

      <p className="bs-callout" data-mcp-catalogue>
        <strong>A disabled manifest is not the last word.</strong> {mcpCatalogueSentence(record)}
      </p>

      <p className="bs-callout" data-payee-quiet-note>
        <strong>Payee quiet is a separate flag.</strong> {PAYEE_QUIET_NOTE}
      </p>
      {activity.state !== "ok" ? (
        <p className="bs-prose" data-payee-quiet-unreadable>
          Payee activity could not be read ({activity.state}) — no payee-quiet flag is shown. The liveness states
          above are the host probe and do not depend on payee activity.
        </p>
      ) : null}

      <p className="bs-prose" data-liveness-live-resources>
        {liveResourceSentence(record)}
      </p>

      <PriceSourceSection />
      <section
        className="bs-section"
        id="manifest-price"
        aria-labelledby="manifest-price-heading"
        data-manifest-price
        data-manifest-price-read-at={MANIFEST_PRICE.readAt}
        data-manifest-price-agreement={MANIFEST_PRICE_AGREEMENT}
      >
        <h2 id="manifest-price-heading">Manifest prices · a no-mark doc is not price-less</h2>
        <p className="bs-prose" data-manifest-price-summary>
          A doc with no <code>x-*</code> mark can still publish a price in its <code>/.well-known/x402</code> manifest.
          Of the no-mark docs that charge, three publish one, and their price sits in three different shapes:
          <code> resources[].price_usd</code>, a top-level <code>accepts[].amount</code>, or a <code>pricing</code> URL
          whose file lists <code>routes[].price</code>. A USD manifest price maps to micro-USD (
          <code>price_usd × 1e6</code>) and is compared with the 402&apos;s <code>accepts[0].amount</code> per resource.
          A resource with no 402 to compare is <strong>unmeasured</strong>, never agreement; the 402 challenge stays
          the authority for pay/deny.
        </p>
        <p className="bs-callout" data-manifest-price-agreement-line>
          <strong>{MANIFEST_PRICE_AGREEMENT}</strong>
        </p>
        <p className="bs-prose" data-manifest-price-methods>
          <strong>GET-or-POST is two methods.</strong> {MANIFEST_PRICE_SUMMARY.eitherMethodResources} listed resources
          state the literal <code>GET-or-POST</code>; each was probed with GET and with POST, and both 402 amounts had
          to agree. A probe that sent an HTTP method named <code>GET-or-POST</code> would get a 400 instead.
        </p>
        {MANIFEST_PRICE.hosts.map((host) => (
          <article
            className="bs-manifest-price-host"
            key={host.host}
            data-manifest-price-host={host.host}
            data-manifest-price-shape={host.manifestShape ?? "none"}
          >
            <h3>
              {host.host} ·{" "}
              <span className="bs-manifest-price-shape" data-manifest-price-shape-label>
                {manifestShapeLabel(host)}
              </span>
            </h3>
            <p className="bs-prose">
              <code>{host.manifestUrl}</code> answered {host.manifestStatus ?? "no answer"};{" "}
              {host.pricingUrl ? (
                <>
                  pricing file <code>{host.pricingUrl}</code> answered {host.pricingStatus ?? "no answer"};{" "}
                </>
              ) : (
                "no pricing URL; "
              )}
              read {host.readAt}.
            </p>
            <p className="bs-manifest-price-scroll-hint">The table scrolls sideways on a narrow screen.</p>
            <div className="bs-manifest-price-table-wrap" tabIndex={0} role="region" aria-label={`${host.host} manifest prices`}>
            <table className="bs-table" data-manifest-price-table>
              <thead>
                <tr>
                  <th scope="col">Resource</th>
                  <th scope="col">Method</th>
                  <th scope="col">Manifest price</th>
                  <th scope="col">402 amount</th>
                  <th scope="col">priceAgrees</th>
                </tr>
              </thead>
              <tbody>
                {host.resources.map((resource) => (
                  <tr
                    key={resource.url}
                    data-manifest-price-resource={resource.path}
                    data-manifest-price-agrees={agreementLabel(resource)}
                  >
                    <td>
                      <code>{resource.path}</code>
                    </td>
                    <td>{manifestMethodLabel(resource)}</td>
                    <td>
                      {formatMicroUsd(resource.manifestAmountMicroUsd)}
                      {resource.priceKey ? <span className="bs-manifest-price-key"> · {resource.priceKey}</span> : null}
                    </td>
                    <td>{formatMicroUsd(resource.challengeAmountMicroUsd)}</td>
                    <td>
                      <span className={`bs-manifest-price-agrees bs-manifest-price-agrees-${agreementLabel(resource)}`}>
                        {agreementLabel(resource)}
                      </span>
                      {resource.challenge?.bothMethodsAgree === true ? " · GET and POST agree" : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {host.notes.length > 0 ? (
              <p className="bs-prose bs-manifest-price-notes" data-manifest-price-notes>
                <strong>Read notes.</strong> {host.notes.join("; ")}.
              </p>
            ) : null}
          </article>
        ))}
        <p className="bs-prose" data-manifest-price-source>
          Source: <code>data/host-liveness/manifest-price-{MANIFEST_PRICE.readAt}.json</code>, read by{" "}
          <code>scripts/capture-manifest-prices.mjs</code> and re-derived by{" "}
          <code>scripts/lib/host-manifest-price.mjs</code>. A manifest price is a discovery figure, not a payability
          verdict.
        </p>
      </section>

      {record.manifestSample ? (
        <section className="bs-section" id="manifest-sample" aria-labelledby="manifest-sample-heading" data-manifest-sample>
          <h2 id="manifest-sample-heading">
            The sample set · {formatLivenessCount(record.manifestSample.counts["manifest-only"])} hosts only the manifest
            reaches
          </h2>
          <p className="bs-prose" data-sample-set>
            {sampleSetSentence(record)}
          </p>
          <p className="bs-prose" data-manifest-sample-summary>
            {manifestSampleSentence(record)}
          </p>
          <dl className="bs-liveness-states" data-sample-classes>
            {SAMPLE_CLASS_ORDER.map((sampleClass) => (
              <div key={sampleClass}>
                <dt>
                  {SAMPLE_CLASS_LABELS[sampleClass]} · {formatLivenessCount(record.manifestSample?.counts[sampleClass] ?? 0)}
                </dt>
                <dd>{SAMPLE_CLASS_DEFINITIONS[sampleClass]}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <dl className="bs-kv" data-liveness-summary>
        <div>
          <dt>Root-404 hosts</dt>
          <dd>
            <strong>{formatLivenessCount(summary.hosts)}</strong> hosts in the dated capture
          </dd>
        </div>
        <div>
          <dt>Live (402 challenge)</dt>
          <dd>
            <a href="#state-live">
              <strong>{formatLivenessCount(summary.counts.live)}</strong> hosts
            </a>{" "}
            — {formatLivenessCount(summary.resources402)} of {formatLivenessCount(summary.resourcesProbed)} sampled
            resources answered 402 across {formatLivenessCount(summary.sampleHosts)} hosts
          </dd>
        </div>
        <div>
          <dt>Discovery-only</dt>
          <dd>
            <a href="#state-discovery-only">
              <strong>{formatLivenessCount(summary.counts["discovery-only"])}</strong> hosts
            </a>{" "}
            — the discovery file answered 200 but no probed resource answered 402
          </dd>
        </div>
        <div>
          <dt>Discovery unprobed</dt>
          <dd>
            <a href="#state-discovery-unprobed">
              <strong>{formatLivenessCount(summary.counts["discovery-unprobed"])}</strong> hosts
            </a>{" "}
            — a discovery file lists resources, none was in this sample; not counted live
          </dd>
        </div>
        <div>
          <dt>Dead (no discovery file)</dt>
          <dd>
            <a href="#state-dead">
              <strong>{formatLivenessCount(summary.counts.dead)}</strong> hosts
            </a>{" "}
            — the root and <code>/.well-known/x402</code> both answered 404 and no MCP catalogue answered
          </dd>
        </div>
        <div>
          <dt>Probe date</dt>
          <dd>{probeDateLine(record)}</dd>
        </div>
        {record.manifestSample ? (
          <>
            <div>
              <dt>Manifest-advertised sample</dt>
              <dd>
                <a href="#manifest-sample">
                  <strong>{formatLivenessCount(record.manifestSample.counts["manifest-only"])}</strong> hosts
                </a>{" "}
                answer only on a manifest path of {formatLivenessCount(record.manifestSample.hosts)} advertising one
              </dd>
            </div>
            <div>
              <dt>Sample answered on this page</dt>
              <dd>
                <strong>{formatLivenessCount(summary.sampleRows)}</strong> rows ({formatLivenessCount(summary.manifestOnlyRows)}{" "}
                manifest-only)
              </dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>Source</dt>
          <dd>
            Committed probe snapshot <code>data/host-liveness/{record.probeDate ?? "undated"}.json</code>
            {record.mcpProbe ? (
              <>
                {" "}
                and the MCP probe <code>{record.mcpProbe.readAt ?? "undated"}</code> (
                {formatLivenessCount(record.mcpProbe.catalogueHosts)} of {formatLivenessCount(record.mcpProbe.hosts)} hosts
                served a catalogue)
              </>
            ) : null}
            , classified by <code>scripts/lib/host-state.mjs</code>
          </dd>
        </div>
      </dl>

      <section className="bs-section" id="manifest-pricing" aria-labelledby="manifest-pricing-heading" data-manifest-pricing>
        <h2 id="manifest-pricing-heading">The manifest&apos;s pricing field</h2>
        <p className="bs-prose" data-pricing-cohort-line>
          {MANIFEST_PRICING.summary.cohortLine}
        </p>
        <p className="bs-prose">{MANIFEST_PRICING.definition}</p>
        <ul className="bs-pricing-list">
          {MANIFEST_PRICING.hosts.map((host) => (
            <li className="bs-pricing-row" data-pricing-shape={host.shape} key={host.host}>
              <div className="bs-pricing-head">
                <a className="bs-liveness-host" href={`https://${host.host}`} rel="nofollow noopener">
                  {host.host}
                </a>
                <span className={`bs-liveness-state bs-pricing-shape bs-pricing-shape-${host.shape}`}>
                  {pricingShapeLabel(host.shape)}
                </span>
                <span className="bs-pricing-display" data-pricing-display>
                  {pricingDisplayParts(host.display).summary}{" "}
                  <span className="bs-pricing-read">{pricingDisplayParts(host.display).read}</span>
                </span>
              </div>
              <p className="bs-liveness-reason">{host.detail}</p>
              {host.variantOnlyCount > 0 ? (
                <ul className="bs-pricing-variants">
                  {host.variantOnly.map((entry) => (
                    <li data-pricing-variant={entry.classification} key={entry.rawKey}>
                      <code>{entry.rawKey}</code>
                      {entry.priceUsd !== null ? ` · $${entry.priceUsd}` : ""} · {entry.classification} · not a route
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="liveness-states">
        <h2 id="liveness-states">What each state means</h2>
        <dl className="bs-liveness-states">
          {HOST_STATE_ORDER.map((state) => (
            <div key={state}>
              <dt>{stateLabel(state)}</dt>
              <dd>{HOST_STATE_DEFINITIONS[state]}</dd>
            </div>
          ))}
        </dl>
        <h3 id="liveness-handler-states">Live handler sub-states</h3>
        <dl className="bs-liveness-states" data-liveness-handler-states>
          {HANDLER_STATE_ORDER.map((handlerState) => (
            <div key={handlerState}>
              <dt>{handlerLabel(handlerState)}</dt>
              <dd>{HANDLER_STATE_DEFINITIONS[handlerState]}</dd>
            </div>
          ))}
        </dl>
      </section>

      <OutageClassSection />

      {record.handlerProbe ? (
        <section className="bs-section" id="handler-probe" aria-labelledby="handler-probe-heading" data-handler-probe>
          <h2 id="handler-probe-heading">
            Census handler probe · {record.handlerProbe.counts.strict + record.handlerProbe.counts.hostWide} challenge-live
            with a broken handler
          </h2>
          <p className="bs-prose">{handlerProbeSentence(record)}</p>
          {[
            {
              key: "strict",
              title: `Strict handler-broken · ${formatLivenessCount(record.handlerProbe.counts.strict)} hosts`,
              entries: record.handlerProbe.strict,
            },
            {
              key: "host-wide",
              title: `Whole-host broken · ${formatLivenessCount(record.handlerProbe.counts.hostWide)} hosts`,
              entries: record.handlerProbe.hostWide,
            },
          ].map((group) => (
            <div className="bs-handler-probe-group" key={group.key}>
              <h3>{group.title}</h3>
              <ul className="bs-handler-probe-list">
                {group.entries.map((entry) => (
                  <li key={entry.host}>
                    <a className="bs-liveness-host" href={`https://${entry.host}`} rel="nofollow noopener">
                      {entry.host}
                    </a>
                    <span
                      className={`bs-liveness-handler bs-liveness-handler-handler-broken bs-liveness-handler-${
                        entry.handlerKind ?? group.key
                      }`}
                    >
                      {handlerLabel("handler-broken")} · {entry.handlerKind ?? group.key}
                    </span>
                    <span className="bs-handler-probe-detail">
                      sample <code>{entry.samplePath}</code> answered {entry.sampleStatus} while the paid route answered 402
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {visibleStates.map(({ state, rows, count }) => (
        <section
          className="bs-section bs-liveness-group"
          id={`state-${state}`}
          key={state}
          aria-labelledby={`state-${state}-heading`}
        >
          <div className="bs-liveness-group-head">
            <h2 id={`state-${state}-heading`}>
              {stateLabel(state)} · {formatLivenessCount(count)} host{count === 1 ? "" : "s"}
            </h2>
            <p className="bs-prose">{HOST_STATE_DEFINITIONS[state as HostState]}</p>
          </div>
          <LivenessHostRows
            rows={attachPayeeQuiet(rows, activity.lastTransfer, activity.asOf)}
            probeDate={record.probeDate}
          />
        </section>
      ))}

      <p className="bs-prose">
        This is a dated measurement by 402board / PayStage, not an endorsement or a verdict on any host. A discovery
        file is not a price list, a platform 402 with no PAYMENT-REQUIRED/payTo is not a challenge, and a 402 is not a
        fulfilled call; settlements are measured separately on <Link href="/">the board</Link>.
      </p>
    </main>
  );
}

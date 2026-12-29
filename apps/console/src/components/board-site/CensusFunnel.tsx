import { CENSUS_FUNNEL, formatFunnelCount, funnelGapLabel } from "@/lib/census-funnel";

/**
 * #1568 — the census funnel on 402board `/sellers`.
 *
 * Shows the five census counts with the gap between them: census hosts → with a price →
 * answering a payment challenge → with a payee (sweep join) → all three. Each count carries
 * its source and date. Hosts with no `lastCheck` are called unchecked, not dead. "Seller" is
 * used only for the price + challenge + payee count: the census hosts are not sellers, and
 * answering with a challenge is not enough to be called one.
 */
export function CensusFunnel() {
  return (
    <section
      className="bs-section bs-census-funnel"
      aria-labelledby="census-funnel-heading"
      data-census-funnel="true"
      data-funnel-steps={CENSUS_FUNNEL.steps.length}
      data-funnel-counts={CENSUS_FUNNEL.steps.map((step) => step.count).join(",")}
      data-census-hosts={CENSUS_FUNNEL.counts.hosts}
      data-census-unchecked={CENSUS_FUNNEL.unchecked.count}
      data-census-seller-count={CENSUS_FUNNEL.seller.count}
    >
      <h2 id="census-funnel-heading">{CENSUS_FUNNEL.title}</h2>
      <p className="bs-prose" data-census-funnel-statement>
        {CENSUS_FUNNEL.statement}
      </p>
      <ol className="bs-funnel-steps" data-census-funnel-list>
        {CENSUS_FUNNEL.steps.map((step, index) => (
          <li
            className={`bs-funnel-step${index === CENSUS_FUNNEL.steps.length - 1 ? " bs-funnel-step-final" : ""}`}
            key={step.key}
            data-funnel-step={step.key}
            data-funnel-count={step.count}
            data-funnel-gap={step.gapFromPrevious ?? undefined}
          >
            <div className="bs-funnel-main">
              <span className="bs-funnel-index">{index + 1}</span>
              <span className="bs-funnel-label">{step.label}</span>
            </div>
            <div className="bs-funnel-num">
              <strong className="bs-funnel-count">{formatFunnelCount(step.count)}</strong>
              <span className="bs-funnel-share">
                {step.sharePct.toFixed(1)}% of {formatFunnelCount(CENSUS_FUNNEL.counts.hosts)}
              </span>
            </div>
            <div className="bs-funnel-gap">{funnelGapLabel(step.gapFromPrevious)}</div>
            <div className="bs-funnel-detail">
              <span className="bs-funnel-reason">{step.gapReason ?? "the full census population"}</span>
              <span className="bs-funnel-source" data-funnel-source>
                source: {step.source}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <p className="bs-callout bs-funnel-callout" data-census-unchecked-sentence>
        <strong>Unchecked is not dead.</strong> {CENSUS_FUNNEL.unchecked.sentence} {CENSUS_FUNNEL.unchecked.note}
      </p>
      <p className="bs-funnel-seller" data-census-seller-definition>
        <strong>Seller means all three.</strong> {CENSUS_FUNNEL.seller.definition} {CENSUS_FUNNEL.seller.sentence}{" "}
        {CENSUS_FUNNEL.seller.note}
      </p>
      {(() => {
        // #2052 (adopting ops #1706): a 402 is not one state. A Vercel DEPLOYMENT_DISABLED 402 is
        // not an x402 seller and not a paywall, and a seller with no discovery manifest is still a
        // seller; the block names both so a bare 402 count is never read as supply.
        const liveState = CENSUS_FUNNEL.liveState;
        if (!liveState) return null;
        return (
          <div
            className="bs-callout bs-funnel-callout bs-funnel-live-state"
            data-census-live-state="true"
            data-live-state-disabled={liveState.deploymentDisabled.count}
            data-live-state-disabled-hosts={liveState.deploymentDisabled.hostList.join(",")}
            data-live-state-manifestless={liveState.manifestless.count}
            data-live-state-manifestless-hosts={liveState.manifestless.hostList.join(",")}
            data-live-state-in-census={liveState.manifestless.inCensus}
            data-live-state-not-in-census={liveState.manifestless.notInCensus.join(",")}
            data-live-state-measured={liveState.measuredOn}
          >
            <strong>{liveState.title}.</strong> <span data-live-state-sentence>{liveState.sentence}</span>
            <ul className="bs-funnel-live-state-classes" data-live-state-class-list>
              {liveState.classes.map((entry) => (
                <li
                  className="bs-funnel-live-state-class"
                  key={entry.key}
                  data-live-state-class={entry.key}
                  data-live-state-class-count={entry.count}
                >
                  <span className="bs-funnel-live-state-head">
                    <code className="bs-funnel-live-state-label">{entry.label}</code>
                    <span className="bs-funnel-live-state-count">{entry.count}</span>
                  </span>
                  <span className="bs-funnel-live-state-definition">{entry.definition}</span>
                  <span className="bs-funnel-live-state-hosts">
                    {entry.hosts.map((host) => (
                      <code className="bs-funnel-live-state-host" key={host}>
                        {host}
                      </code>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            <span className="bs-funnel-live-state-note" data-live-state-note>
              {liveState.note}
            </span>
          </div>
        );
      })()}
      <p className="bs-prose bs-funnel-note" data-census-funnel-overlaps>
        {CENSUS_FUNNEL.gaps.note} {CENSUS_FUNNEL.sources.sweep.note}
      </p>
      {(() => {
        const split = (CENSUS_FUNNEL as unknown as { priceWithout402Split?: PriceWithout402SplitArtifact })
          .priceWithout402Split;
        if (!split) return null;
        const discovery = split.discoverySplit;
        return (
          <div
            className="bs-callout bs-funnel-callout bs-funnel-split"
            data-price-without-402-split="true"
            data-split-total={split.total}
            data-split-documented-path={split.documentedPath}
            data-split-no-path={split.noPath}
            data-split-at-402={split.at402}
            data-split-not-found-404={split.notFound404}
            data-split-unreachable={split.unreachable}
            data-split-ok-200={split.ok200}
            data-split-bad-request-400={split.badRequest400}
            data-split-measured={split.measuredOn}
            data-split-discovery-total={discovery?.total}
            data-split-recovered-402={discovery?.counts.recovered402}
            data-split-discovery-no-402={discovery?.counts.discoveryNo402}
            data-split-validated-no-402={discovery?.counts.validatedNo402}
            data-split-no-discovery={discovery?.counts.noDiscovery}
            data-split-prior-404={discovery?.prior.notFound404}
            data-split-prior-200={discovery?.prior.ok200}
            data-split-discovery-measured={discovery?.measuredOn}
          >
            <strong>{split.title}.</strong>{" "}
            {discovery ? (
              <span data-split-discovery-sentence data-split-not-dead>{discovery.sentence}</span>
            ) : null}
            <ul className="bs-funnel-split-classes">
              {(discovery ?? split).classes.map((entry) => (
                <li
                  key={entry.key}
                  data-split-class={entry.key}
                  data-split-discovery-class={entry.key}
                  data-split-class-count={entry.count}
                >
                  {entry.label}: <strong>{formatFunnelCount(entry.count)}</strong> ({entry.sharePct.toFixed(1)}%)
                </li>
              ))}
              {discovery
                ? discovery.priorClasses.map((entry) => (
                    <li
                      key={`prior-${entry.key}`}
                      data-split-prior-class={entry.key}
                      data-split-prior-count={entry.count}
                    >
                      {entry.label}: <strong>{formatFunnelCount(entry.count)}</strong> ({entry.sharePct.toFixed(1)}%)
                    </li>
                  ))
                : null}
            </ul>
            <span data-split-sentence>{split.sentence}</span>
          </div>
        );
      })()}
    </section>
  );
}

interface PriceWithout402SplitArtifact {
  title: string;
  total: number;
  documentedPath: number;
  noPath: number;
  at402: number;
  notFound404: number;
  unreachable: number;
  ok200: number;
  badRequest400: number;
  measuredOn: string;
  classes: { key: string; label: string; count: number; sharePct: number }[];
  priorClasses: { key: string; label: string; count: number; sharePct: number }[];
  statusClasses: { key: string; label: string; count: number; sharePct: number }[];
  discoverySplit?: {
    schema: string;
    row: number;
    measuredOn: string;
    total: number;
    counts: { total: number; recovered402: number; discoveryNo402: number; validatedNo402: number; noDiscovery: number };
    prior: { notFound404: number; ok200: number };
    recoveredByPrior: { prior404: number; prior200: number };
    classes: { key: string; label: string; count: number; sharePct: number }[];
    priorClasses: { key: string; label: string; count: number; sharePct: number }[];
    notDeadClass: string;
    sources: Record<string, unknown>;
    sentence: string;
    note: string;
    listFile: string;
  };
  sentence: string;
  note: string;
}

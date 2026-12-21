import type { Metadata } from "next";
import Link from "next/link";
import {
  HANDLER_STATE_DEFINITIONS,
  HANDLER_STATE_ORDER,
  HOST_LIVENESS,
  HOST_STATE_DEFINITIONS,
  HOST_STATE_ORDER,
  SAMPLE_CLASS_DEFINITIONS,
  SAMPLE_CLASS_LABELS,
  SAMPLE_CLASS_ORDER,
  formatLivenessCount,
  handlerLabel,
  handlerProbeSentence,
  livenessSummarySentence,
  liveResourceSentence,
  manifestSampleSentence,
  probeDateLine,
  probedUrlSentence,
  rowsInState,
  sampleSetSentence,
  sampleText,
  stateLabel,
  type HostLivenessRow,
  type HostState,
} from "@/lib/host-liveness";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-static";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/liveness")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/** The count cell: a live row shows the number of its 402 resources beside how many were probed. */
function countText(row: HostLivenessRow): string {
  const resources = formatLivenessCount(row.resourceCount);
  const probed = formatLivenessCount(row.resourcesProbed);
  if (row.state === "live") {
    return `${resources} 402 resource${row.resourceCount === 1 ? "" : "s"} of ${probed} probed`;
  }
  if (row.state === "discovery-only") {
    return row.resourcesProbed > 0
      ? `0 402 resources of ${probed} probed`
      : "0 402 resources · none listed";
  }
  if (row.state === "discovery-unprobed") {
    return `0 402 resources · ${formatLivenessCount(row.resourcesTotal)} listed, none probed`;
  }
  if (row.state === "dead") return "0 402 resources · no discovery file";
  return "0 402 resources · unknown";
}

function HostRows({ rows }: { rows: HostLivenessRow[] }) {
  return (
    <ul className="bs-liveness-list">
      {rows.map((row) => (
        <li className="bs-liveness-row" data-state={row.state} key={row.host}>
          <div className="bs-liveness-main">
            <a className="bs-liveness-host" href={`https://${row.host}`} rel="nofollow noopener">
              {row.host}
            </a>
            <span className="bs-liveness-badges">
              <span className={`bs-liveness-state bs-liveness-state-${row.state}`}>{stateLabel(row.state)}</span>
              {row.state === "live" && row.handlerState ? (
                <span
                  className={`bs-liveness-handler bs-liveness-handler-${row.handlerState}${
                    row.handlerKind ? ` bs-liveness-handler-${row.handlerKind}` : ""
                  }`}
                >
                  {handlerLabel(row.handlerState)}
                  {row.handlerKind ? ` · ${row.handlerKind === "strict" ? "strict" : "host-wide"}` : ""}
                </span>
              ) : null}
            </span>
          </div>
          <div className="bs-liveness-count" data-live={row.live ? "true" : "false"}>
            {countText(row)}
          </div>
          <div className="bs-liveness-sample" data-sample-source={row.sample?.sampleSource ?? "none"}>
            <span className="bs-liveness-label">Free sample</span>{" "}
            <span className="bs-liveness-sample-text">{sampleText(row)}</span>
          </div>
          <div className="bs-liveness-probed">
            <span className="bs-liveness-label">Probed URL</span>{" "}
            <code>{row.probedUrl}</code>
          </div>
          <p className="bs-liveness-reason">{row.reason}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * `/liveness` — the root-404 host liveness view (#1379).
 *
 * The page reads the committed, dated probe snapshot rather than probing at request time. A root 404
 * is shown as root behaviour; only a resource that answered 402 makes the host live, and a discovery
 * file with no 402 resource is `discovery-only`. Every row prints the URL that was probed.
 */
export default function LivenessPage() {
  const record = HOST_LIVENESS;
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
        decided from (for a live host, a resource URL that answered 402). No payment was made; a 402 is a challenge,
        not a sale.
      </p>

      <p className="bs-prose" data-liveness-live-resources>
        {liveResourceSentence(record)}
      </p>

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
          <dt>Live (402 resource)</dt>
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
            — the root and <code>/.well-known/x402</code> both answered 404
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
            Committed probe snapshot <code>data/host-liveness/{record.probeDate ?? "undated"}.json</code>, classified
            by <code>scripts/lib/host-state.mjs</code>
          </dd>
        </div>
      </dl>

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
          <HostRows rows={rows} />
        </section>
      ))}

      <p className="bs-prose">
        This is a dated measurement by 402board / PayStage, not an endorsement or a verdict on any host. A discovery
        file is not a price list and a 402 is not a fulfilled call; settlements are measured separately on{" "}
        <Link href="/">the board</Link>.
      </p>
    </main>
  );
}

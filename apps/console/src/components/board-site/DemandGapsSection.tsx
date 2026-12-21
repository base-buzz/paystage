import {
  DEMAND_CAPTURE,
  DEMAND_GAP_METHOD,
  DEMAND_GAPS,
  assertDemandGapsPublishable,
  evidenceLabel,
  supplySentence,
  type DemandGapEntry,
} from "@/lib/demand-gaps";

/**
 * The three capabilities agents ask for that nothing in the catalogue sells (#967).
 *
 * **The demand evidence is the point of the section, not a caption.** Each card carries the request in its own words,
 * the source URL, the date it was published, the date we read it, and one of `measured` / `quoted` / `anecdotal` as a
 * visible word beside the claim. `tests/demand-gaps.test.ts` renders this component and fails if the word is missing,
 * or if an anecdotal entry is presented as measured.
 *
 * **The absence of our own capture is stated before the entries, not after them.** A page that lists demand without
 * saying "we have no committed per-request capture" implies a measurement we do not have; the `data-demand-capture`
 * paragraph exists so a reader meets the limit first.
 *
 * **The supply count is a name scan and says so in the same section.** The catalogue artefacts carry host, name and
 * path, not a description of each endpoint's behaviour, so the section never prints "nobody sells it" without the
 * sentence that explains what the zero does and does not prove.
 */
function EvidenceLine({ entry }: { entry: DemandGapEntry }) {
  const isLink = /^https?:\/\//.test(entry.source);
  return (
    <p className="board-demand-copy" data-demand-evidence-line={entry.id} style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.7 }}>
      <span
        className="board-badge"
        data-evidence-class={entry.evidenceClass}
        title={`Evidence class: ${entry.evidenceClass}. The page accepts only measured, quoted or anecdotal.`}
      >
        {evidenceLabel(entry)}
      </span>{" "}
      <span data-demand-source>
        {isLink ? (
          <a href={entry.source} target="_blank" rel="noopener noreferrer nofollow">
            {entry.source}
          </a>
        ) : (
          <code>{entry.source}</code>
        )}
      </span>{" "}
      · published <time dateTime={entry.sourceDate}>{entry.sourceDate}</time> · read{" "}
      <time dateTime={entry.readDate}>{entry.readDate}</time>
    </p>
  );
}

/** One capability card. Exported so the test can render a fixture with a stripped class and see the page go red. */
export function DemandGapCard({ entry }: { entry: DemandGapEntry }) {
  return (
    <article
      data-demand-gap={entry.id}
      style={{ border: "1px solid var(--line, #d8d8d8)", borderRadius: 8, padding: "12px 14px" }}
    >
      <h3 style={{ margin: 0, fontSize: 16 }}>{entry.capability}</h3>
      <p className="board-demand-copy" style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.7 }}>
        <strong>Who asks:</strong> {entry.whoAsks}
      </p>
      <blockquote
        data-demand-evidence-quote={entry.id}
        style={{ margin: "10px 0 0", paddingLeft: 12, borderLeft: "3px solid var(--line, #d8d8d8)", fontSize: 13, lineHeight: 1.7 }}
      >
        “{entry.evidence}”
      </blockquote>
      <EvidenceLine entry={entry} />
      <p className="board-demand-copy" data-demand-supply={entry.id} style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.7 }}>
        {supplySentence(entry)}
      </p>
    </article>
  );
}

export function DemandGapsSection() {
  assertDemandGapsPublishable();
  return (
    <section className="board-section" aria-labelledby="demand-gaps-heading" data-demand-gaps>
      <div className="board-section-head">
        <h2 id="demand-gaps-heading">Three capabilities agents ask for that nothing here sells</h2>
        <span className="board-section-sub">each with its demand evidence, its class, and the date we read it</span>
      </div>

      <p className="board-note" data-demand-capture>
        <strong>{DEMAND_CAPTURE.headline}</strong> {DEMAND_CAPTURE.statement}
      </p>

      <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
        {DEMAND_GAPS.entries.map((entry) => (
          <DemandGapCard key={entry.id} entry={entry} />
        ))}
      </div>

      <p className="board-note" data-demand-gaps-method>
        <strong>How the supply side was counted.</strong> {DEMAND_GAP_METHOD.scan}. {DEMAND_GAP_METHOD.limitation}
      </p>

      <p className="board-note" data-demand-capture-sources>
        <strong>Where the demand figures come from.</strong> The quotes are public requests in the x402 protocol
        repository, read on {DEMAND_CAPTURE.measured.date} and published on the dates on each card. Our own capture
        reads: {DEMAND_CAPTURE.measured.events.toLocaleString("en-US")} events,{" "}
        {DEMAND_CAPTURE.measured.demandHostNull.toLocaleString("en-US")} without a recorded <code>demand_host</code>,{" "}
        {DEMAND_CAPTURE.measured.demandHostSet} with a host, {DEMAND_CAPTURE.measured.distinctHosts} distinct hosts —{" "}
        {DEMAND_CAPTURE.measured.detail} ({DEMAND_CAPTURE.measured.sourceLabel}, read{" "}
        {DEMAND_CAPTURE.measured.date}).
      </p>
    </section>
  );
}

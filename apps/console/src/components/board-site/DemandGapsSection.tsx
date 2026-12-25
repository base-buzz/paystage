import {
  DEMAND_CAPTURE,
  DEMAND_GAP_METHOD,
  DEMAND_GAPS,
  DEMAND_SUPPLY,
  asksOutnumberSellers,
  assertDemandGapsPublishable,
  assertDemandSupplyPublishable,
  demandSupplyRows,
  evidenceLabel,
  formatCount,
  mostOversuppliedBySellers,
  ratioLabel,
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

/**
 * #1829 — the grouped protocol asks beside named supply.
 *
 * Every figure comes from `demand-supply.generated.json` (generated from `docs/state/x402-issues-<date>.json` and the
 * dated observatory capture by `scripts/gen-demand-supply.mjs`). The snapshot date is printed beside the table, the
 * name-match caveat is printed in the same block, and `assertDemandSupplyPublishable` refuses to render when the issue
 * snapshot and capture are more than 7 days apart. The two findings are derived from the rows, not retyped:
 * payment-on-delivery is the group where asks outnumber named sellers, and discovery is the group most oversupplied by
 * name.
 */
function DemandSupplyBlock() {
  assertDemandSupplyPublishable();
  const rows = demandSupplyRows();
  const upsideDown = rows.filter(asksOutnumberSellers);
  const oversupplied = mostOversuppliedBySellers();
  return (
    <div data-demand-supply style={{ marginTop: 26, paddingTop: 18, paddingBottom: 6, borderTop: "1px solid var(--line, #d8d8d8)", maxWidth: "var(--bs-max)" }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>What agents ask the protocol for, beside what the market sells by name</h3>
      <p className="board-demand-copy" data-demand-supply-populations style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.7, maxWidth: 820 }}>
        <strong>Asks:</strong> {formatCount(DEMAND_SUPPLY.issueSource.featureProposalIssues)} open feature/proposal issues
        among the {formatCount(DEMAND_SUPPLY.populations.issuesSampled)} newest open issues in{" "}
        <code>{DEMAND_SUPPLY.issueSource.repo ?? "x402-foundation/x402"}</code>, snapshot{" "}
        <time dateTime={DEMAND_SUPPLY.asOf} data-demand-supply-issue-date>{DEMAND_SUPPLY.asOf}</time>.{" "}
        <strong>Named sellers:</strong> {formatCount(DEMAND_SUPPLY.capture.providers)} providers in the{" "}
        <time dateTime={DEMAND_SUPPLY.capture.captureDate} data-demand-supply-capture-date>{DEMAND_SUPPLY.capture.captureDate}</time>{" "}
        observatory capture, matched on hostname and display name only.
      </p>

      <div
        style={{
          marginTop: 12,
          padding: "4px 8px 10px",
          border: "1px solid var(--lp-line)",
          borderRadius: 8,
          background: "var(--lp-panel)",
          overflowX: "auto",
        }}
      >
        <table
          data-demand-supply-table
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, lineHeight: 1.5, color: "var(--lp-text, #eceef4)" }}
        >
          <caption
            data-demand-supply-asof
            style={{ captionSide: "bottom", textAlign: "left", padding: "10px 4px 0", fontSize: 12.5, color: "var(--lp-text, #eceef4)", lineHeight: 1.6 }}
          >
            Ask snapshot <time dateTime={DEMAND_SUPPLY.asOf}>{DEMAND_SUPPLY.asOf}</time> · named supply captured{" "}
            <time dateTime={DEMAND_SUPPLY.capture.captureDate}>{DEMAND_SUPPLY.capture.captureDate}</time>.
          </caption>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "1px solid var(--lp-line, #2a2f3a)", background: "var(--lp-line-soft)" }}>
              <th scope="col" style={{ padding: "8px 8px 8px 4px", fontWeight: 700, color: "var(--lp-text, #eceef4)" }}>Group</th>
              <th scope="col" style={{ padding: "8px 8px", fontWeight: 700, textAlign: "right", color: "var(--lp-text, #eceef4)" }}>Asks</th>
              <th scope="col" style={{ padding: "8px 8px", fontWeight: 700, textAlign: "right", lineHeight: 1.3, color: "var(--lp-text, #eceef4)" }}>Named sellers</th>
              <th scope="col" style={{ padding: "8px 4px 8px 8px", fontWeight: 700, textAlign: "right", color: "var(--lp-text, #eceef4)" }}>Ratio</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((category, index) => {
              const upside = asksOutnumberSellers(category);
              return (
                <tr
                  key={category.name}
                  data-demand-supply-category={category.name}
                  data-asks-vs-sellers={upside ? "asks-outnumber-sellers" : category.sellers > category.asks ? "sellers-outnumber-asks" : "balanced"}
                  style={{
                    borderBottom: index === rows.length - 1 ? "none" : "1px solid var(--lp-line)",
                    background: upside ? "color-mix(in srgb, var(--lp-amber) 8%, transparent)" : undefined,
                  }}
                >
                  <td style={{ padding: "10px 8px 10px 4px", verticalAlign: "top", minWidth: 100 }}>
                    <strong style={{ overflowWrap: "anywhere", color: "var(--lp-text, #eceef4)" }}>{category.name}</strong>
                    {upside ? (
                      <span
                        data-demand-supply-badge
                        style={{
                          display: "inline-block",
                          marginTop: 4,
                          padding: "1px 7px",
                          borderRadius: 999,
                          border: "1px solid color-mix(in srgb, var(--lp-amber) 55%, transparent)",
                          color: "var(--lp-amber, #f5b544)",
                          fontSize: 11,
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                        }}
                      >
                        asks &gt; sellers
                      </span>
                    ) : null}
                    {category.description ? (
                      <div style={{ fontSize: 13, color: "var(--lp-text, #eceef4)", marginTop: 3, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                        {category.description}
                      </div>
                    ) : null}
                  </td>
                  <td
                    data-demand-supply-asks={category.name}
                    data-source="observatory"
                    data-captured-at={DEMAND_SUPPLY.asOf}
                    style={{ padding: "10px 8px", textAlign: "right", verticalAlign: "top", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                  >
                    {formatCount(category.asks)}
                  </td>
                  <td
                    data-demand-supply-sellers={category.name}
                    data-source="observatory"
                    data-captured-at={DEMAND_SUPPLY.capture.captureDate}
                    style={{ padding: "10px 8px", textAlign: "right", verticalAlign: "top", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                  >
                    {formatCount(category.sellers)}
                  </td>
                  <td
                    data-demand-supply-ratio={category.name}
                    data-source="observatory"
                    data-captured-at={DEMAND_SUPPLY.asOf}
                    style={{ padding: "10px 4px 10px 8px", textAlign: "right", verticalAlign: "top", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                  >
                    {ratioLabel(category)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {upsideDown.length > 0 || oversupplied ? (
        <p className="board-demand-copy" data-demand-supply-finding style={{ margin: "12px 0 0", fontSize: 13, lineHeight: 1.7, maxWidth: 720 }}>
          {upsideDown.length > 0 ? (
            <>
              <strong>{upsideDown.map((category) => category.name).join(", ")}</strong>{" "}
              {upsideDown.length === 1 ? "is the one group where" : "are the groups where"} asks outnumber named sellers (
              {upsideDown
                .map(
                  (category) =>
                    `${formatCount(category.asks)} asks, ${formatCount(category.sellers)} named sellers, ratio ${ratioLabel(category)}`,
                )
                .join("; ")}
              ).
            </>
          ) : null}{" "}
          {oversupplied ? (
            <>
              <strong>{oversupplied.name}</strong> is the group most oversupplied by name:{" "}
              {formatCount(oversupplied.asks)} asks against {formatCount(oversupplied.sellers)} named sellers.
            </>
          ) : null}
        </p>
      ) : null}

      <p className="board-note" data-demand-supply-caveat style={{ color: "var(--lp-text, #eceef4)", fontSize: 12.5, lineHeight: 1.7, maxWidth: 720 }}>
        <strong>Name-match caveat.</strong> {DEMAND_SUPPLY.caveats.join(" ")}
      </p>

      <p className="board-note" data-demand-supply-rule style={{ color: "var(--lp-text, #eceef4)", fontSize: 12.5, lineHeight: 1.7, maxWidth: 720 }}>
        <strong>How each group was counted.</strong> {DEMAND_SUPPLY.rule.issuePopulation}{" "}
        {DEMAND_SUPPLY.rule.issueClassification} {DEMAND_SUPPLY.rule.sellerPopulation} {DEMAND_SUPPLY.rule.ratio}
      </p>
    </div>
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

      <DemandSupplyBlock />
    </section>
  );
}

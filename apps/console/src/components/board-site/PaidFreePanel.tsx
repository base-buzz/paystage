import {
  PAID_FREE_HOSTS,
  paidFreeCohortLine,
  paidFreeFlagLabel,
  paidFreeManifestTotal,
  paidFreeReadDate,
  paidFreeRouteAnswers402,
  paidFreeRouteOverlap,
  paidFreeRouteText,
  paidFreeSourcesLine,
  paidFreeStatusLabel,
  paidFreeSummaryLine,
  summarizePaidFreeHosts,
  type PaidFreeHost,
} from "@/lib/host-paid-free";

/**
 * #1535 — paid and free are two declared lists per host, never one merged list.
 *
 * Every host of the 8-host capture is a card: the summary line (`paid N · free M · overlap K`), each
 * list's source beside it, the paid and free routes in separate columns, and a route in both lists
 * flagged in each list rather than dropped from one. A host that contradicts itself is refused, not
 * merged; a declared free route answering 402 is flagged, not reclassified; a prose `freeTier` is a
 * rate limit, not routes. The cohort line carries the 2026-12-17 read date.
 *
 * The figures are the committed capture (`host-paid-free.generated.json`), read 2026-12-17; the
 * page renders this component and does not retype a count.
 */
export function PaidFreePanel({
  hosts = PAID_FREE_HOSTS,
  published = paidFreeCohortLine(),
}: {
  hosts?: PaidFreeHost[];
  published?: string;
}) {
  const totals = summarizePaidFreeHosts(hosts);
  const manifestTotal = paidFreeManifestTotal();
  /** The capture's own cohort size: a preview of one host must not restate the 8-host read as a 1-host one. */
  const cohortHosts = PAID_FREE_HOSTS.length;
  const hostWord = (n: number) => `${n} host${n === 1 ? "" : "s"}`;
  return (
    <section className="board-section board-paid-free" aria-labelledby="paid-free-heading" data-paid-free-panel>
      <div className="board-section-head">
        <h2 id="paid-free-heading">Paid and free, kept separate</h2>
        <span className="board-section-sub">
          {hostWord(totals.hosts)}{totals.hosts === cohortHosts ? "" : " shown"} · {totals.paid} paid routes · {totals.free} free routes · {totals.overlap} in both
          lists · read {paidFreeReadDate()}
        </span>
      </div>

      <p className="board-summary" data-paid-free-cohort>
        {published}
      </p>
      <p className="board-note">
        A route is <strong>paid</strong> if it is in the manifest&apos;s paid containers (
        <code>resources[]</code>, <code>endpoints[]</code>, <code>items[]</code>) or answers a 402, and{" "}
        <strong>free</strong> if a <code>free*</code> field or a pricing file declares it. <strong>Free is not</strong>{" "}
        &ldquo;not in <code>resources[]</code>&rdquo; and is never the complement of the paid list. {cohortHosts} of the{" "}
        {manifestTotal} discovery manifests declare a free list; the other {manifestTotal - cohortHosts} declare none,
        so their free count is 0 rather than their paid count.
      </p>

      <div className="board-paid-free-cards" data-paid-free-cards>
        {hosts.map((host) => {
          const status = paidFreeStatusLabel(host);
          return (
            <article
              className={`board-paid-free-card board-paid-free-card-${status}`}
              key={host.host}
              data-host-paid-free={host.host}
              data-paid-free-status={host.status}
              data-paid-free-overlap={host.overlapCount}
            >
              <header className="board-paid-free-head">
                <h3 className="board-paid-free-host" title={host.host}>
                  {host.host}
                </h3>
                <span className={`board-paid-free-badge board-paid-free-badge-${status}`} data-paid-free-status-label>
                  {status}
                </span>
              </header>
              <p className="board-paid-free-summary" data-paid-free-summary>
                {paidFreeSummaryLine(host)}
              </p>
              <p className="board-paid-free-sources" data-paid-free-sources>
                {paidFreeSourcesLine(host)}
              </p>

              {host.overlapCount > 0 ? (
                <p className="board-paid-free-alert" data-paid-free-contradiction>
                  <strong>Contradiction — refused, not merged.</strong> {host.overlapCount} route
                  {host.overlapCount === 1 ? "" : "s"} in both lists (
                  {host.overlap.map((entry) => entry.path).join(", ")}). Each list still shows it, flagged{" "}
                  <em>in both lists</em>.
                </p>
              ) : host.flags.some((flag) => flag.type === "free-route-answers-402") ? (
                <p className="board-paid-free-alert" data-paid-free-flagged>
                  <strong>Flagged.</strong> A declared free route answered 402 — it stays in the free list and is
                  marked, not reclassified as paid.
                </p>
              ) : null}

              <div className="board-paid-free-grid">
                <div className="board-paid-free-list" data-paid-free-list="paid">
                  <p className="board-paid-free-list-head">
                    Paid <span className="board-paid-free-count" data-paid-free-count="paid">{host.paidCount}</span>
                  </p>
                  <p className="board-paid-free-source" data-paid-free-list-source="paid">
                    source: <code>{host.paidSource}</code>
                  </p>
                  {host.paid.length > 0 ? (
                    <ul className="board-paid-free-rows" data-paid-free-rows-total={host.paidCount}>
                      {host.paid.map((route) => {
                        const overlap = paidFreeRouteOverlap(host, route);
                        return (
                          <li
                            className={`board-paid-free-row${overlap ? " board-paid-free-row-overlap" : ""}`}
                            key={`paid ${route.method} ${route.path}`}
                            data-paid-free-route={`${route.method} ${route.path}`}
                            data-paid-free-overlap={overlap ? "true" : undefined}
                          >
                            <code className="board-paid-free-path">{paidFreeRouteText(route)}</code>
                            {overlap ? (
                              <span className="board-paid-free-flag board-paid-free-flag-overlap" data-paid-free-flag="overlap">
                                {paidFreeFlagLabel({ type: "paid-free-overlap" })}
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="board-paid-free-empty" data-paid-free-empty="paid">
                      No paid route declared.
                    </p>
                  )}
                </div>

                <div className="board-paid-free-list" data-paid-free-list="free">
                  <p className="board-paid-free-list-head">
                    Free <span className="board-paid-free-count" data-paid-free-count="free">{host.freeCount}</span>
                  </p>
                  <p className="board-paid-free-source" data-paid-free-list-source="free">
                    source: <code>{host.freeSource}</code>
                  </p>
                  {host.free.length > 0 ? (
                    <ul className="board-paid-free-rows" data-paid-free-rows-total={host.freeCount}>
                      {host.free.map((route) => {
                        const overlap = paidFreeRouteOverlap(host, route);
                        const free402 = paidFreeRouteAnswers402(host, route);
                        return (
                          <li
                            className={`board-paid-free-row${overlap ? " board-paid-free-row-overlap" : ""}`}
                            key={`free ${route.method} ${route.path}`}
                            data-paid-free-route={`${route.method} ${route.path}`}
                            data-paid-free-overlap={overlap ? "true" : undefined}
                          >
                            <code className="board-paid-free-path">{paidFreeRouteText(route)}</code>
                            {overlap ? (
                              <span className="board-paid-free-flag board-paid-free-flag-overlap" data-paid-free-flag="overlap">
                                {paidFreeFlagLabel({ type: "paid-free-overlap" })}
                              </span>
                            ) : free402 ? (
                              <span className="board-paid-free-flag board-paid-free-flag-402" data-paid-free-flag="answers-402">
                                {paidFreeFlagLabel(free402)}
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="board-paid-free-empty" data-paid-free-empty="free">
                      {host.rateLimit.length > 0 ? "No free route declared — freeTier is a rate limit, not routes." : "No free route declared."}
                    </p>
                  )}
                  {host.rateLimit.length > 0 ? (
                    <p className="board-paid-free-prose" data-paid-free-rate-limit>
                      <strong>Rate limit, not routes:</strong> {host.rateLimit.map((entry) => entry.text).join(" · ")}
                    </p>
                  ) : null}
                </div>
              </div>

              <p className="board-paid-free-probe" data-paid-free-probe>
                {host.freeProbe
                  ? `First declared free route probed ${host.freeProbe.method} ${host.freeProbe.path} → ${host.freeProbe.status}${host.freeProbe.status === 200 ? " (not a 402 challenge)" : ""}.`
                  : host.rateLimit.length > 0
                    ? "No free route to probe — freeTier is a prose rate limit."
                    : "No free route declared to probe."}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

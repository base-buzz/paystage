import {
  LOOP_SERIES,
  MERGE_COROLLARY,
  NOT_A_TARGET_SENTENCE,
  SERIES_EXPLANATION,
  assertLoopSeries,
  doublingSentence,
  latestHeadline,
  mergeSentence,
  queueSentence,
  reliabilitySentence,
  throughputSentence,
  type LoopSeriesRecord,
  type LoopWeek,
} from "@/lib/loop-series";

/**
 * #1202: the weekly loop series, separating reliability from throughput.
 *
 * The headline states the latest week's two claims separately, whether throughput doubled and by how much,
 * and repeats that the series reports rather than sets a target. Every row shows the merge count beside
 * the closure count and the open/available queue beside the week. The grid becomes stacked cards on a phone
 * so no column is clipped or hidden behind a horizontal scroll.
 */
export function LoopSeriesPanel({ record = LOOP_SERIES }: { record?: LoopSeriesRecord }) {
  const series = assertLoopSeries(record);
  const weeks = series.weeks.slice().reverse();
  return (
    <section className="loop-series-panel" aria-labelledby="loop-series-heading">
      <header className="loop-series-head">
        <p className="loop-series-eyebrow">The loop · weekly series · measured through {series.measuredThrough}</p>
        <h1 id="loop-series-heading">{latestHeadline(series)}</h1>
        <p className="loop-series-not-target">{NOT_A_TARGET_SENTENCE}</p>
      </header>

      <p className="loop-series-caption">
        One row per 7-day UTC window from {series.seriesStart}; the latest window may be in progress and says how many
        days it observed.
      </p>

      <div className="loop-series-grid" role="table" aria-label="Weekly loop reliability and throughput">
        <div className="loop-series-row loop-series-row-head" role="row">
          <div role="columnheader">Week</div>
          <div role="columnheader">Days with a closure (reliability)</div>
          <div role="columnheader">Closures/day (throughput)</div>
          <div role="columnheader">Closures</div>
          <div role="columnheader">Merges</div>
          <div role="columnheader">Open rows</div>
          <div role="columnheader">Available rows</div>
          <div role="columnheader">Did throughput double?</div>
        </div>
        {weeks.map((week: LoopWeek) => (
          <div className="loop-series-row" role="row" data-week={week.week} key={week.week}>
            <div className="loop-series-cell loop-series-cell-week" role="rowheader" data-label="Week">
              <div className="loop-series-value">
                <span className="loop-series-week">{week.label}</span>
                <span className="loop-series-week-meta" title={`${week.window.start} → ${week.window.end}`}>
                  starts {week.window.start}
                </span>
                <span className="loop-series-week-meta">
                  {week.window.complete ? "7/7 days" : `${week.window.observedDays}/7 days so far`}
                </span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Days with a closure">
              <div className="loop-series-value">
                <span className="loop-series-figure">
                  {week.reliability.daysWithClosure}/{week.window.observedDays}
                </span>
                <span className="loop-series-cell-note">{reliabilitySentence(week)}</span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Closures/day">
              <div className="loop-series-value">
                <span className="loop-series-figure">{throughputSentence(week)}</span>
                <span className="loop-series-cell-note">{week.throughput.closures} closures</span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Closures">
              <div className="loop-series-value">
                <span className="loop-series-figure">{week.throughput.closures}</span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Merges">
              <div className="loop-series-value">
                <span className="loop-series-figure">
                  {week.merges === null ? "not measured" : `${week.merges} of ${week.throughput.closures} closed`}
                </span>
                <span className="loop-series-cell-note">
                  {week.merges === null
                    ? week.mergeNote
                    : week.lanesPushed === null
                      ? mergeSentence(week)
                      : `${week.lanesPushed} lanes pushed`}
                </span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Open rows">
              <div className="loop-series-value">
                <span className="loop-series-figure">{week.queue.openRows}</span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Available rows">
              <div className="loop-series-value">
                <span className="loop-series-figure">{week.queue.availableRows}</span>
                <span className="loop-series-cell-note">
                  {week.queue.openRows} open on {week.queue.measuredAt}
                </span>
              </div>
            </div>
            <div className="loop-series-cell" role="cell" data-label="Doubled?">
              <div className="loop-series-value">
                <span className="loop-series-doubling" data-doubled={String(week.comparison.doubled)}>
                  {week.comparison.doubled === null
                    ? "no prior week"
                    : week.comparison.doubled
                      ? "doubled"
                      : "did not double"}
                </span>
                <span className="loop-series-cell-note">
                  {week.comparison.doubled === null
                    ? "no prior week"
                    : week.comparison.ratio !== null && week.comparison.changePct !== null
                      ? `${week.comparison.ratio.toFixed(2)}× the prior week (${week.comparison.changePct >= 0 ? "+" : ""}${week.comparison.changePct.toFixed(1)}%)`
                      : "not comparable"}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="loop-series-notes">
        <p className="loop-series-why">{SERIES_EXPLANATION}</p>
        <p>{MERGE_COROLLARY}</p>
        <p>
          Source: <code>loop-series.source.json</code> (queried {series.source.queriedAt}, {series.source.timezone});
          every figure is re-derived by <code>scripts/gen-loop-series.mjs</code> and guarded by{" "}
          <code>scripts/check-loop-series.mjs</code>, which fails when a week has no entry.
        </p>
        <p>
          Definitions: {series.definitions.reliability}; {series.definitions.throughput};{" "}
          {series.definitions.merges}; {series.definitions.queue}.
        </p>
      </div>
    </section>
  );
}

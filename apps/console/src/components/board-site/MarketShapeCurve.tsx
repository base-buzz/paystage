import {
  excludedOutlierLabel,
  latestShape,
  shapeSentence,
  shapeSeries,
  shapeThresholds,
  thresholdHistory,
  thresholdLabelUsd,
  sparklinePoints,
} from "@/lib/market-shape";
import { INFLOW_CAVEAT } from "@/lib/market-inflow";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";

/**
 * #1178 — the market's shape curve, on the board.
 *
 * Five sparklines, one per weekly income threshold ($0.14, $1, $10, $100, $1,000), each beside the
 * sentence `of N sellers, M clear $X per week`. Every number is read from the committed append-only
 * series (`market-shape.generated.jsonl`); nothing is typed here. The caption names the capture date
 * and the excluded outlier, and says x402 is early without turning a level into a forecast.
 */
export function MarketShapeCurve() {
  const series = shapeSeries();
  const latest = latestShape();
  if (!latest) {
    return (
      <section className="board-section board-shape" aria-labelledby="shape-heading" data-market-shape>
        <div className="board-section-head">
          <h2 id="shape-heading">The market&apos;s shape — sellers above five weekly thresholds</h2>
        </div>
        <p className="board-note" data-market-shape-empty>
          No shape capture is committed yet. The first observatory snapshot will append a row here; a missing
          capture is not shown as zero.
        </p>
      </section>
    );
  }

  const thresholds = shapeThresholds();
  const first = series[0];
  const outlier = excludedOutlierLabel(latest);

  return (
    <section className="board-section board-shape" aria-labelledby="shape-heading" data-market-shape>
      <div className="board-section-head">
        <h2 id="shape-heading">The market&apos;s shape — sellers above five weekly thresholds</h2>
        <span className="board-section-sub">
          trailing 7-day window · capture {latest.at} · excluded outlier {outlier}
        </span>
      </div>
      <p className="board-note" data-market-shape-note>
        These are USDC-inflow thresholds, not x402 revenue: the figure is every USDC receipt to a payout address,
        whatever the source.{" "}
        {series.length} capture{series.length === 1 ? "" : "s"} from {first.at} to {latest.at}. Each row counts
        host listings in the x402 Observatory&apos;s 7-day capture with <code>income7dUsd</code> at or above the
        threshold, with the named outlier ({outlier}) excluded from both the count and the population. A seller
        here is a host listing in that capture, one row per provider — not a distinct payout address. The income
        figure is the payee&apos;s income, repeated on each host that shares its payee; a payee with several hosts
        therefore appears on several rows. <span data-income-repeat-sentence>{INCOME_REPEAT_WARNING}</span> The series is
        append-only at <code>apps/console/src/lib/market-shape.generated.jsonl</code>, so a later reader can see
        whether the tail moved. x402 is early; this reports the dated level and its shape, never a forecast.
      </p>
      <p className="board-note" data-inflow-caveat>
        {INFLOW_CAVEAT}.
      </p>
      <div className="board-shape-grid">
        {thresholds.map((threshold) => {
          const history = thresholdHistory(threshold);
          const values = history.map((point) => point.sellers);
          const points = sparklinePoints(values);
          const pointList = points.split(" ").filter(Boolean);
          const lastPoint = pointList[pointList.length - 1];
          const last = history[history.length - 1];
          const entry = latest.thresholds.find((item) => item.thresholdUsd === threshold);
          const label = thresholdLabelUsd(threshold);
          const [lastX, lastY] = (lastPoint ?? "").split(",");
          return (
            <article className="board-shape-card" key={threshold} data-shape-threshold={threshold}>
              <div className="board-shape-card-head">
                <span className="board-shape-threshold">
                  {label}
                  <span> / week</span>
                </span>
                {entry?.share !== null && entry?.share !== undefined ? (
                  <span className="board-shape-share">{(entry.share * 100).toFixed(1)}% of sellers</span>
                ) : null}
              </div>
              <svg
                className="board-shape-spark"
                data-sparkline={threshold}
                data-points={values.length}
                viewBox="0 0 180 48"
                role="img"
                aria-label={`Sellers clearing ${label} per week across ${values.length} captures: ${values.join(", ")}`}
              >
                <polyline
                  points={points}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                {lastX !== undefined && lastY !== undefined ? (
                  <circle cx={Number(lastX)} cy={Number(lastY)} r="2.5" fill="currentColor" />
                ) : null}
              </svg>
              <p className="board-shape-sentence" data-shape-sentence={threshold}>
                {shapeSentence(latest, threshold)}
              </p>
              <span className="board-shape-range">
                {history[0].sellers.toLocaleString("en-US")} on {history[0].at} → {last.sellers.toLocaleString("en-US")} on{" "}
                {last.at}
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}

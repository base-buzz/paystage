/**
 * The row's 24-hour line, drawn from the numbers the card was given.
 *
 * **No path is painted and no point is invented:** `sparklinePoints` maps each stored bucket to an x/y pair, so a
 * fixture can assert the output and a reader can check the array. A line with no movement is still 24 real zeros —
 * the UI beside it says `no movement`, and the SVG carries `data-flat="true"` rather than a decorative wave.
 */
export function sparklinePoints(values: number[], width = 72, height = 18): string {
  if (!Array.isArray(values) || values.length === 0) return "";
  const safe = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const max = Math.max(...safe, 1);
  const step = safe.length === 1 ? 0 : width / (safe.length - 1);
  return safe
    .map((value, index) => {
      const x = Math.round(index * step * 100) / 100;
      const y = Math.round((height - (value / max) * height) * 100) / 100;
      return `${x},${y}`;
    })
    .join(" ");
}

export interface SparklineProps {
  values: number[];
  /** The card's own words, used for the accessible name. */
  label: string;
  moved: boolean;
  width?: number;
  height?: number;
}

export function Sparkline({ values, label, moved, width = 72, height = 18 }: SparklineProps) {
  const points = sparklinePoints(values, width, height);
  return (
    <svg
      className={`deck-sparkline${moved ? "" : " deck-sparkline--flat"}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={moved ? `${label}, 24 hourly points` : `${label}: no movement in 24 hours`}
      data-sparkline-points={points}
      data-flat={moved ? "false" : "true"}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

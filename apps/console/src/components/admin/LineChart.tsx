import { formatChartValue, type ChartFormat } from "@/lib/admin-charts";

/**
 * Hand-rolled SVG time-series primitives (no chart library).
 *
 * `LineChart` draws one or more lines over the same x buckets; null values break the line rather than
 * being drawn as zero, and every point carries a native `<title>` so its value is readable on hover.
 * `StackedBarChart` draws the stacked daily series (requests by source/property, spend by model).
 * Geometry only: the surrounding chart panel prints the latest/peak/min values and the window/as-of/n.
 */

export interface ChartLikePoint {
  key: string;
  label: string;
  value: number | null;
}

export interface ChartLikeSeries {
  key: string;
  label: string;
  points: ChartLikePoint[];
}

const COLOURS = [
  "var(--accent)",
  "var(--lp-amber, #f5a524)",
  "var(--lp-mint, #34d399)",
  "#7c3aed",
  "#db2777",
  "#0284c7",
  "#64748b",
];

const WIDTH = 640;
const PAD_TOP = 14;
const PAD_BOTTOM = 14;

function numericValues(series: readonly ChartLikeSeries[]): number[] {
  const values: number[] = [];
  for (const line of series) {
    for (const point of line.points) {
      if (point.value !== null && Number.isFinite(point.value)) values.push(point.value);
    }
  }
  return values;
}

function axisLabels(points: readonly ChartLikePoint[]): string[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [points[0]!.label];
  // A week fits every date; longer windows keep first/middle/last so the axis stays legible.
  if (points.length <= 7) return points.map((point) => point.label);
  const middle = Math.floor((points.length - 1) / 2);
  return [points[0]!.label, points[middle]!.label, points[points.length - 1]!.label];
}

function Legend({
  series,
  format,
  aggregate = "latest",
}: {
  series: readonly ChartLikeSeries[];
  format: ChartFormat;
  aggregate?: "latest" | "sum";
}) {
  if (series.length <= 1) return null;
  return (
    <ul className="admin-chart-legend" data-chart-legend>
      {series.map((line, index) => {
        const values = line.points
          .map((point) => point.value)
          .filter((value): value is number => value !== null && Number.isFinite(value));
        const figure =
          aggregate === "sum"
            ? values.reduce((sum, value) => sum + value, 0)
            : values[values.length - 1] ?? null;
        return (
          <li key={line.key}>
            <span aria-hidden className="admin-chart-swatch" style={{ background: COLOURS[index % COLOURS.length] }} />
            <span>{line.label}</span>
            {figure !== null && values.length > 0 ? (
              <strong data-legend-value={line.key}>{formatChartValue(figure, format)}</strong>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function LineChart({
  series,
  format,
  height = 180,
  ariaLabel,
}: {
  series: readonly ChartLikeSeries[];
  format: ChartFormat;
  height?: number;
  ariaLabel?: string;
}) {
  const values = numericValues(series);
  if (values.length === 0) return null;
  const min = Math.min(0, ...values);
  const rawMax = Math.max(1, ...values);
  const max = rawMax === min ? min + 1 : rawMax + (rawMax - min) * 0.08;
  const plotHeight = height - PAD_TOP - PAD_BOTTOM;
  const longest = Math.max(...series.map((line) => line.points.length), 1);
  const xFor = (index: number, length: number) =>
    length <= 1 ? WIDTH / 2 : 8 + (index / (length - 1)) * (WIDTH - 16);
  const yFor = (value: number) => PAD_TOP + (1 - (value - min) / (max - min)) * plotHeight;

  return (
    <div className="admin-chart" data-chart-svg="line" role="img" aria-label={ariaLabel}>
      <Legend series={series} format={format} />
      <svg viewBox={`0 0 ${WIDTH} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden="true">
        <line x1={0} x2={WIDTH} y1={PAD_TOP + plotHeight} y2={PAD_TOP + plotHeight} stroke="var(--border)" strokeWidth={1} />
        {series.map((line, seriesIndex) => {
          const colour = COLOURS[seriesIndex % COLOURS.length];
          const length = line.points.length;
          let current: Array<{ x: number; y: number }> = [];
          const segments: Array<Array<{ x: number; y: number }>> = [];
          line.points.forEach((point, index) => {
            if (point.value === null || !Number.isFinite(point.value)) {
              if (current.length > 0) segments.push(current);
              current = [];
              return;
            }
            current.push({ x: xFor(index, length), y: yFor(point.value) });
          });
          if (current.length > 0) segments.push(current);
          return (
            <g key={line.key} data-series={line.key}>
              {segments.map((segment, index) =>
                segment.length === 1 ? null : (
                  <path
                    key={index}
                    d={`M ${segment.map((entry) => `${entry.x.toFixed(1)} ${entry.y.toFixed(1)}`).join(" L ")}`}
                    fill="none"
                    stroke={colour}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ),
              )}
              {line.points.map((point, index) => {
                if (point.value === null || !Number.isFinite(point.value)) return null;
                return (
                  <circle
                    key={`${point.key}-${index}`}
                    cx={xFor(index, length)}
                    cy={yFor(point.value)}
                    r={longest <= 14 ? 3 : 2}
                    fill={colour}
                    data-point={point.key}
                    data-point-value={point.value}
                  >
                    <title>{`${line.label} · ${point.label}: ${formatChartValue(point.value, format)}`}</title>
                  </circle>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="admin-chart-axis" aria-hidden="true">
        {axisLabels(series[0]?.points ?? []).map((label, index) => (
          <span key={`${label}-${index}`}>{label}</span>
        ))}
      </div>
    </div>
  );
}

export function StackedBarChart({
  series,
  format,
  height = 180,
  ariaLabel,
}: {
  series: readonly ChartLikeSeries[];
  format: ChartFormat;
  height?: number;
  ariaLabel?: string;
}) {
  const values = numericValues(series);
  if (values.length === 0) return null;
  const length = Math.max(...series.map((line) => line.points.length), 0);
  const totals = Array.from({ length }, (_, index) => {
    let sum = 0;
    let measured = false;
    for (const line of series) {
      const value = line.points[index]?.value;
      if (value !== null && value !== undefined && Number.isFinite(value)) {
        sum += value;
        measured = true;
      }
    }
    return measured ? sum : null;
  });
  const max = Math.max(1, ...totals.filter((value): value is number => value !== null));
  const plotHeight = height - PAD_TOP - PAD_BOTTOM;
  const slot = WIDTH / Math.max(1, length);
  const barWidth = Math.max(2, Math.min(40, slot * 0.62));
  const labels = series[0]?.points ?? [];

  return (
    <div className="admin-chart" data-chart-svg="stacked-bars" role="img" aria-label={ariaLabel}>
      <Legend series={series} format={format} aggregate="sum" />
      <svg viewBox={`0 0 ${WIDTH} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden="true">
        <line x1={0} x2={WIDTH} y1={PAD_TOP + plotHeight} y2={PAD_TOP + plotHeight} stroke="var(--border)" strokeWidth={1} />
        {Array.from({ length }, (_, index) => {
          let yCursor = PAD_TOP + plotHeight;
          const x = index * slot + (slot - barWidth) / 2;
          return (
            <g key={`bar-${index}`} data-bucket={labels[index]?.key ?? String(index)}>
              {series.map((line, seriesIndex) => {
                const point = line.points[index];
                const value = point?.value;
                if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return null;
                const segmentHeight = (value / max) * plotHeight;
                yCursor -= segmentHeight;
                return (
                  <rect
                    key={line.key}
                    x={x}
                    y={yCursor}
                    width={barWidth}
                    height={Math.max(1, segmentHeight)}
                    fill={COLOURS[seriesIndex % COLOURS.length]}
                    data-point={point?.key}
                    data-point-value={value}
                  >
                    <title>{`${line.label} · ${point?.label ?? ""}: ${formatChartValue(value, format)}`}</title>
                  </rect>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div
        className="admin-chart-axis"
        aria-hidden="true"
        style={
          axisLabels(labels).length === labels.length && labels.length > 0
            ? { display: "grid", gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))`, textAlign: "center" }
            : { paddingLeft: `${50 / Math.max(1, length)}%`, paddingRight: `${50 / Math.max(1, length)}%` }
        }
      >
        {axisLabels(labels).map((label, index) => (
          <span key={`${label}-${index}`}>{label}</span>
        ))}
      </div>
    </div>
  );
}

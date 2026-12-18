/**
 * A tiny SVG sparkline for a scorecard. Decoration over a number the card already prints: no axes,
 * no labels, no tooltip. Missing points break the line, and a series with no measured value draws nothing
 * — a scorecard for an unread source must not show a flat zero line.
 */
export function Sparkline({
  points,
  height = 34,
}: {
  points: readonly { key: string; label: string; value: number | null }[];
  height?: number;
}) {
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length === 0) return null;
  const width = 160;
  const pad = 3;
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const xFor = (index: number) =>
    points.length <= 1 ? width / 2 : pad + (index / (points.length - 1)) * (width - pad * 2);
  const yFor = (value: number) => pad + (1 - (value - min) / (max - min)) * (height - pad * 2);

  let current: Array<{ x: number; y: number }> = [];
  const segments: Array<Array<{ x: number; y: number }>> = [];
  points.forEach((point, index) => {
    if (point.value === null || !Number.isFinite(point.value)) {
      if (current.length > 0) segments.push(current);
      current = [];
      return;
    }
    current.push({ x: xFor(index), y: yFor(point.value) });
  });
  if (current.length > 0) segments.push(current);

  return (
    <svg
      data-sparkline
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {segments.map((segment, index) =>
        segment.length === 1 ? (
          <circle key={index} cx={segment[0]!.x} cy={segment[0]!.y} r={2} fill="var(--accent)" />
        ) : (
          <path
            key={index}
            d={`M ${segment.map((entry) => `${entry.x.toFixed(1)} ${entry.y.toFixed(1)}`).join(" L ")}`}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1.6}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  );
}

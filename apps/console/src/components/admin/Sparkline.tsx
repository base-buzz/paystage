"use client";

import { Line, LineChart, ResponsiveContainer } from "recharts";

/**
 * A KPI's trend in one line.
 *
 * Recharts is already a dependency, so this adds no package. The chart is deliberately minimal: one
 * solid line, no axes, no grid, no tooltip. Greyscale legibility is a requirement, so shape and
 * position carry the trend and **the number is printed in the card** — the sparkline is `aria-hidden`
 * decoration over a value the reader can already see. Nothing is hover-only.
 *
 * A series the source did not report is not a flat line at zero: `data.length === 0` renders the same
 * en dash the card prints, so "not measured" cannot look like "measured zero".
 */
export function Sparkline({ data, label }: { data: readonly number[]; label: string }) {
  if (data.length === 0) {
    return (
      <div aria-hidden="true" style={{ height: 40, display: "flex", alignItems: "center", color: "var(--muted)" }}>
        <span style={{ fontSize: "var(--admin-fs-label)" }}>— no series</span>
      </div>
    );
  }

  const points = data.map((value, index) => ({ index, value }));
  return (
    <div aria-hidden="true" title={label} style={{ height: 40, width: "100%", color: "var(--text)", opacity: 0.85 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
          <Line
            type="monotone"
            dataKey="value"
            stroke="currentColor"
            strokeWidth={1.5}
            dot={data.length <= 12 ? { r: 1.6, fill: "currentColor", strokeWidth: 0 } : false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { VolumePoint } from "@/lib/types";
import {
  emptyProvenanceCounts,
  PROVENANCE_COLORS,
  PROVENANCE_LABELS,
  PROVENANCE_TITLES,
} from "@/lib/provenance";

/**
 * Call volume, one series per provenance label.
 *
 * The chart used to draw only two lines and call the green one "Not ours". `real` was the default for
 * an unlabelled call, so that line could not support the claim. All four labels are now drawn and
 * the totals under the heading repeat them, so the shape and the count are read from the same facts.
 */
export function VolumeChart({ data }: { data: VolumePoint[] }) {
  const totals = emptyProvenanceCounts();
  for (const point of data) {
    for (const label of PROVENANCE_LABELS) totals[label] += point[label];
  }

  return (
    <section className="panel" style={{ padding: 16 }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <h2 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>
          Call volume · 24h
        </h2>
        <div style={{ display: "flex", gap: 12, fontSize: 12, flexWrap: "wrap" }}>
          {PROVENANCE_LABELS.map((label) => (
            <span key={label} title={PROVENANCE_TITLES[label]} style={{ color: PROVENANCE_COLORS[label] }}>
              ● {label} {totals[label]}
            </span>
          ))}
        </div>
      </header>
      <div style={{ width: "100%", height: 220 }}>
        <ResponsiveContainer>
          <AreaChart data={data} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid stroke="#232733" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="bucket"
              tick={{ fill: "#8b90a0", fontSize: 11 }}
              axisLine={{ stroke: "#232733" }}
              tickLine={false}
              interval={3}
            />
            <YAxis
              tick={{ fill: "#8b90a0", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip
              contentStyle={{
                background: "#161922",
                border: "1px solid #232733",
                borderRadius: 8,
                fontSize: 12,
              }}
              labelStyle={{ color: "#e6e8ee" }}
            />
            {PROVENANCE_LABELS.map((label) => (
              <Area
                key={label}
                type="monotone"
                dataKey={label}
                stroke={PROVENANCE_COLORS[label]}
                strokeWidth={2}
                fill={PROVENANCE_COLORS[label]}
                fillOpacity={0.12}
                name={label}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

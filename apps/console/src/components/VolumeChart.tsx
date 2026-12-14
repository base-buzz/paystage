"use client";

import { AreaLine, type AreaLineSeries } from "@/components/charts/AreaLine";
import { seriesColor, useApexTheme } from "@/components/charts/apex-theme";
import type { VolumePoint } from "@/lib/types";
import { emptyProvenanceCounts, PROVENANCE_LABELS, PROVENANCE_TITLES } from "@/lib/provenance";

/**
 * Call volume, one series per provenance label.
 *
 * The chart used to draw only two lines and call the green one "Not ours". `real` was the default for
 * an unlabelled call, so that line could not support the claim. All four labels are now drawn and
 * the totals under the heading repeat them, so the shape and the count are read from the same facts.
 *
 * Migrated to ApexCharts on 2026-12-12 (Master's single-library decision). The public
 * props are unchanged, so `/console` and `/lab` do not know which library draws this. Colours come
 * only from `apex-theme`; the totals above the plot keep the values readable in greyscale, and the
 * legend swatch is the same palette entry as the series.
 */
export function VolumeChart({ data }: { data: VolumePoint[] }) {
  const tokens = useApexTheme();

  const totals = emptyProvenanceCounts();
  for (const point of data) {
    for (const label of PROVENANCE_LABELS) totals[label] += point[label];
  }

  const series: AreaLineSeries[] = PROVENANCE_LABELS.map((label) => ({
    name: label,
    data: data.map((point) => point[label]),
  }));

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
          {PROVENANCE_LABELS.map((label, index) => (
            <span key={label} title={PROVENANCE_TITLES[label]}>
              <span aria-hidden style={{ color: seriesColor(index, tokens) }}>
                ●
              </span>{" "}
              <span style={{ color: "var(--muted)" }}>
                {label} {totals[label]}
              </span>
            </span>
          ))}
        </div>
      </header>
      <AreaLine
        series={series}
        categories={data.map((point) => point.bucket)}
        kind="area"
        height={220}
        unit="calls"
        ariaLabel="Call volume over the last 24 hours, split by provenance label"
      />
    </section>
  );
}

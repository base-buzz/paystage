"use client";

import { useEffect, useState } from "react";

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
/**
 * The axis is read by a person, not parsed by a machine: a bucket is an ISO instant, so print the
 * wall clock in New Zealand time rather than the first ten characters of the ISO string. The previous
 * axis showed `2026-1…` because Apex trimmed the raw timestamp — a dated chart whose dates cannot be
 * read is not dated (vision review, 2026-12-14).
 */
/**
 * Fold the hourly buckets into wider ones on a phone. Apex does not honour `tickAmount` on a
 * category axis: at 390px it tried to place 24 labels on a 230px plot and hid all but a row of
 * clipped characters. Six four-hour buckets are the same 24 hours with labels that fit.
 */
function foldBuckets(data: VolumePoint[], factor: number): VolumePoint[] {
  if (factor <= 1 || data.length <= factor) return data;
  const out: VolumePoint[] = [];
  for (let i = 0; i < data.length; i += factor) {
    const chunk = data.slice(i, i + factor);
    const first = chunk[0];
    if (!first) continue;
    const merged: VolumePoint = { bucket: first.bucket, ...emptyProvenanceCounts() };
    for (const point of chunk) {
      for (const label of PROVENANCE_LABELS) merged[label] += point[label];
    }
    out.push(merged);
  }
  return out;
}

function axisLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("en-NZ", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Pacific/Auckland",
  });
}

export function VolumeChart({ data }: { data: VolumePoint[] }) {
  const tokens = useApexTheme();
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 640px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  const points = narrow ? foldBuckets(data, 4) : data;

  const totals = emptyProvenanceCounts();
  for (const point of points) {
    for (const label of PROVENANCE_LABELS) totals[label] += point[label];
  }

  const series: AreaLineSeries[] = PROVENANCE_LABELS.map((label) => ({
    name: label,
    data: points.map((point) => point[label]),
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
          Call volume · 24h <span style={{ fontWeight: 400, color: "var(--muted)" }}>NZ</span>
        </h2>
        <div style={{ display: "flex", gap: 12, fontSize: 12, flexWrap: "wrap" }}>
          {PROVENANCE_LABELS.map((label, index) => (
            <span key={label} title={PROVENANCE_TITLES[label]}>
              <span aria-hidden style={{ color: seriesColor(index, tokens) }}>
                ●
              </span>{" "}
              <span style={{ color: "var(--text)" }}>
                {label} {totals[label]}
              </span>
            </span>
          ))}
        </div>
      </header>
      <AreaLine
        series={series}
        categories={points.map((point) => axisLabel(point.bucket))}
        kind="area"
        height={220}
        unit="calls"
        ariaLabel="Call volume over the last 24 hours, split by provenance label"
      />
    </section>
  );
}

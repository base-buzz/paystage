"use client";

import dynamic from "next/dynamic";
import type { ApexOptions } from "apexcharts";
import { baseOptions, gridLineColor, useApexTheme } from "./apex-theme";

/**
 * The console's only chart primitive.
 *
 * `react-apexcharts` is loaded through a client-only dynamic import: Apex touches `window`/`document`
 * on import, so a server render of this module must never evaluate it (plan §4's "charts own their
 * data provenance" and the Master's 2026-12-12 single-library decision).
 *
 * Geometry, not colour (plan §8.4): an optional `secondary` series is drawn **dashed with no fill**, so
 * a reader can tell the two axes apart in greyscale without consulting the legend. Numbers are printed
 * in the surrounding card and repeated in the tooltip, so no value is hover-only.
 */
const ApexChart = dynamic(() => import("react-apexcharts"), {
  ssr: false,
  loading: () => <div style={{ width: "100%", height: "100%" }} />,
});

export type AreaLineSeries = {
  name: string;
  /** `null` is a gap the source did not report — Apex draws a break, not a zero. */
  data: readonly (number | null)[];
};

export type AreaLineKind = "area" | "line" | "bar" | "stacked-bar" | "stacked-area";

export type AreaLineProps = {
  series: readonly AreaLineSeries[];
  categories: readonly string[];
  kind?: AreaLineKind;
  height?: number;
  /** Appended to every tooltip and axis value, e.g. `"calls"`. */
  unit?: string;
  /** Drawn dashed with no fill — the dual-axis geometry rule. */
  secondary?: readonly AreaLineSeries[];
  /**
   * How many x-axis ticks to draw. A 24-bucket series at 390px otherwise asks Apex to fit 24
   * 11px labels; it hides them into a row of dots, which reads as a rendering fault. Six or eight
   * named hours is the point of the axis.
   */
  tickAmount?: number;
  /** Put the secondary series on its own y-axis (plan §8.4: two axes, not one). */
  splitAxes?: boolean;
  /** Bucket indices to shade — the loop chart's jam hours. Geometry, not colour, so it survives greyscale. */
  shadedBands?: readonly number[];
  shadeLabel?: string;
  /** Decoration over a number the card already prints (KPI sparklines): no axes, no tooltip. */
  decorative?: boolean;
  ariaLabel?: string;
};

type ApexChartType = "area" | "line" | "bar";

function chartTypeFor(kind: AreaLineKind): ApexChartType {
  switch (kind) {
    case "bar":
    case "stacked-bar":
      return "bar";
    case "line":
      return "line";
    case "area":
    case "stacked-area":
    default:
      return "area";
  }
}

function withUnit(value: number | null, unit?: string): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (!unit) return value.toLocaleString("en-NZ");
  // "1 calls" is what the first axis tick said; the unit is plural only when the value is.
  const label = value === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit;
  return `${value.toLocaleString("en-NZ")} ${label}`;
}

export function AreaLine({
  series,
  categories,
  kind = "area",
  height = 220,
  unit,
  secondary,
  tickAmount,
  splitAxes = false,
  shadedBands,
  shadeLabel,
  decorative = false,
  ariaLabel,
}: AreaLineProps) {
  const tokens = useApexTheme();

  const primary = series.map((s) => ({ name: s.name, data: [...s.data] }));
  const other = (secondary ?? []).map((s) => ({ name: s.name, data: [...s.data], type: "line" as const }));
  const hasPoints = [...primary, ...other].some((s) => s.data.length > 0);

  if (!hasPoints) {
    return (
      <div
        aria-hidden={decorative || undefined}
        style={{
          height,
          display: "flex",
          alignItems: "center",
          color: tokens.muted,
          fontSize: "var(--admin-fs-label, 12px)",
        }}
      >
        <span>— no series</span>
      </div>
    );
  }

  const base = baseOptions(tokens);
  const baseYAxis = Array.isArray(base.yaxis) ? base.yaxis[0] : base.yaxis;
  const isBar = kind === "bar" || kind === "stacked-bar";
  const isStacked = isBar || kind === "stacked-area";
  const chartType = other.length > 0 && kind === "area" ? "line" : chartTypeFor(kind);

  // Primary series keep their kind in a combo chart; the secondary is always an unfilled dashed line.
  // With `splitAxes`, each series is also assigned a y-axis index, so closures and queue depth never
  // share a scale.
  const apexSeries =
    other.length > 0
      ? [
          ...primary.map((s) => ({
            ...s,
            type: isBar ? ("bar" as const) : (chartTypeFor(kind) as "area" | "line"),
            ...(splitAxes ? { yaxis: 0 } : {}),
          })),
          ...other.map((s) => ({ ...s, ...(splitAxes ? { yaxis: 1 } : {}) })),
        ]
      : primary;

  const isStackedArea = kind === "stacked-area";
  const hasSplit = splitAxes && other.length > 0;

  // Primary values are closures/calls, secondary are queue levels: each axis starts at zero and leaves
  // headroom so a peak point never touches the chart border. Without the headroom the apex marker is
  // clipped by the gridline and reads as a rendering fault.
  const maxValue = (seriesList: readonly { data: readonly (number | null)[] }[]): number => {
    let max = 0;
    for (const entry of seriesList) {
      for (const value of entry.data) if (typeof value === "number" && Number.isFinite(value) && value > max) max = value;
    }
    return max;
  };
  // Count axes want whole-number ticks: a "24.167" tick on a call count is a chart artefact, not a
  // measurement. Snap the ceiling to a whole multiple of the tick step (four intervals / five labels).
  const niceMax = (value: number): number | undefined => {
    if (!(value > 0)) return undefined;
    const step = Math.max(1, Math.ceil((value * 1.05) / 4));
    return step * 4;
  };
  // A stacked area's top boundary is the sum of its bands, not the largest band: using the largest
  // band clips the upper bands above the plot.
  const stackedMax = (() => {
    if (kind !== "stacked-area" || primary.length === 0) return 0;
    const width = Math.max(...primary.map((entry) => entry.data.length));
    let max = 0;
    for (let index = 0; index < width; index += 1) {
      const sum = primary.reduce((total, entry) => {
        const value = entry.data[index];
        return total + (typeof value === "number" && Number.isFinite(value) ? value : 0);
      }, 0);
      if (sum > max) max = sum;
    }
    return max;
  })();
  const primaryMax = niceMax(kind === "stacked-area" ? stackedMax : maxValue(primary));
  const secondaryMax = niceMax(maxValue(other));

  // Group contiguous shaded buckets into one band with one label: a two-hour jam is one shaded band
  // labelled "jam", not two adjacent labels that collide or read as duplicates.
  const validShaded = [...new Set((shadedBands ?? []).filter((index) => index >= 0 && index < categories.length))].sort(
    (a, b) => a - b,
  );
  const shadedRuns: Array<{ start: number; end: number }> = [];
  for (const index of validShaded) {
    const last = shadedRuns[shadedRuns.length - 1];
    if (last && index === last.end + 1) last.end = index;
    else shadedRuns.push({ start: index, end: index });
  }

  const annotations: ApexOptions["annotations"] =
    !decorative && shadedRuns.length > 0
      ? {
          xaxis: shadedRuns.map((run) => ({
            x: categories[run.start],
            x2: categories[Math.min(run.end + 1, categories.length - 1)],
            fillColor: tokens.muted,
            opacity: 0.42,
            borderColor: tokens.text,
            borderWidth: 1.5,
            // No in-band label: a two-hour band on a phone is narrower than the word "jam", so the
            // text rotated and clipped. The card prints the jam hours and names the shading instead.
            ...(shadeLabel ? { label: { text: shadeLabel, orientation: "horizontal", textAnchor: "middle", style: { color: tokens.muted, fontSize: "10px", background: "transparent" } } } : {}),
          })),
        }
      : undefined;

  const options: ApexOptions = {
    ...base,
    chart: {
      ...base.chart,
      type: chartType,
      stacked: isStacked,
      sparkline: { enabled: decorative },
    },
    ...(annotations ? { annotations } : {}),
    // For the three-band stack, dark -> mid -> light from bottom to top: the thin top band uses the
    // text colour (lightest), the middle uses the accent/text blend, the bottom the accent.
    ...(isStackedArea && base.colors && base.colors.length >= 3
      ? { colors: [base.colors[0], base.colors[2], base.colors[1]] }
      : {}),
    grid: decorative
      ? base.grid
      : {
          ...base.grid,
          borderColor: gridLineColor(tokens),
          padding: {
            top: 10,
            right: hasSplit ? 54 : 28,
            bottom: 0,
            left: hasSplit ? 16 : 14,
          },
        },
    ...(decorative
      ? {}
      : {
          responsive: [
            {
              breakpoint: 520,
              options: {
                chart: { height },
                grid: { padding: { top: 8, right: hasSplit ? 46 : 18, left: hasSplit ? 10 : 10 } },
                xaxis: { tickAmount: categories.length > 6 ? 2 : Math.min(3, categories.length) },
              },
            },
          ],
        }),
    series: apexSeries as ApexOptions["series"],
    stroke: {
      ...base.stroke,
      width: decorative ? 1.5 : kind === "stacked-area" ? 1.5 : splitAxes ? 2.5 : 2,
      // Stacked bands differ by stroke pattern as well as luminance: solid, long-dash, dotted.
      dashArray: kind === "stacked-area" ? [0, 6, 2] : [...primary.map(() => 0), ...other.map(() => 5)],
      ...(splitAxes ? { show: true } : {}),
    },
    markers: {
      // Point dots on the primary line are the geometry half of the dual-axis rule (§8.4); the
      // secondary dashed line carries none, so the two series differ by shape as well as by scale.
      size: decorative
        ? 1.6
        : isStackedArea
          ? 0
          : [...primary.map(() => (splitAxes ? 3 : categories.length <= 24 ? 2.5 : 0)), ...other.map(() => 0)],
      strokeWidth: 0,
      hover: { size: decorative ? 1.6 : 3.5 },
    },
    fill: isStackedArea
      ? {
          ...base.fill,
          // Greyscale legibility is geometry, not hue: the three bands step in luminance *and* carry
          // a fill pattern (solid / diagonal hatch / dots), so the stack survives a monochrome print.
          type: ["solid", "pattern", "pattern"],
          pattern: {
            style: ["solid", "slantedLines", "circles"],
            width: 7,
            height: 7,
            strokeWidth: 2,
          },
          opacity: [0.85, 0.85, 0.85],
        }
      : kind === "line"
        ? {
            ...base.fill,
            // Apex draws a line's stroke through fillPath; an opacity of 0 makes the line invisible.
            opacity: 1,
          }
        : kind === "area"
          ? {
              ...base.fill,
              opacity: other.length > 0 ? [...primary.map(() => 0.12), ...other.map(() => 1)] : 0.12,
            }
          : { ...base.fill, opacity: 0 },
    plotOptions: {
      bar: {
        columnWidth: "58%",
        borderRadius: 2,
        borderRadiusApplication: "end",
        borderRadiusWhenStacked: "last",
      },
    },
    // The cards print the series names, values and line shapes above the plot, so an Apex legend would
    // duplicate that key with colour-only dots that cannot show solid vs dashed.
    legend: { ...base.legend, show: !decorative && other.length > 0 && !splitAxes && !isStackedArea },
    tooltip: {
      ...base.tooltip,
      enabled: !decorative,
      shared: !isBar,
      intersect: false,
      y: { formatter: (value: number) => withUnit(value, unit) },
    },
    xaxis: {
      ...base.xaxis,
      categories: [...categories],
      ...(tickAmount ?? (categories.length > 12 ? 8 : undefined)
        ? { tickAmount: tickAmount ?? 8 }
        : {}),
      labels: {
        ...base.xaxis?.labels,
        show: !decorative,
        rotate: 0,
        hideOverlappingLabels: true,
        // A six-character clock label is not a paragraph: trimming it to "01..." removes the only
        // information it carries. The axis is dated in the card and the full value stays in <title>.
        trim: false,
      },
    },
    yaxis: hasSplit
      ? [
          {
            ...baseYAxis,
            show: !decorative,
            min: 0,
            ...(primaryMax ? { max: primaryMax } : {}),
            tickAmount: 4,
            decimalsInFloat: 0,
            labels: {
              ...baseYAxis?.labels,
              show: !decorative,
              formatter: (value: number) => withUnit(value, unit),
            },
          },
          {
            ...baseYAxis,
            show: !decorative,
            opposite: true,
            min: 0,
            ...(secondaryMax ? { max: secondaryMax } : {}),
            tickAmount: 4,
            decimalsInFloat: 0,
            labels: {
              ...baseYAxis?.labels,
              show: !decorative,
              formatter: (value: number) => withUnit(value, unit),
            },
          },
        ]
      : {
          ...baseYAxis,
          show: !decorative,
          ...(!decorative ? { min: 0, tickAmount: 4, decimalsInFloat: 0 } : {}),
          ...(!decorative && primaryMax && kind === "stacked-area" ? { max: primaryMax } : {}),
          labels: {
            ...baseYAxis?.labels,
            show: !decorative,
            formatter: (value: number) => withUnit(value, unit),
          },
        },
  };

  return (
    <div
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : ariaLabel}
      style={{ width: "100%", height }}
    >
      <ApexChart type={chartType} height={height} width="100%" options={options} series={apexSeries} />
    </div>
  );
}

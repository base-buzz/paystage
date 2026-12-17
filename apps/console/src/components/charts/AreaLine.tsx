"use client";

import dynamic from "next/dynamic";
import type { ApexOptions } from "apexcharts";
import { baseOptions, useApexTheme } from "./apex-theme";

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
  data: readonly number[];
};

export type AreaLineKind = "area" | "line" | "bar" | "stacked-bar";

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
    default:
      return "area";
  }
}

function withUnit(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return "—";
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
  const chartType = other.length > 0 && kind === "area" ? "line" : chartTypeFor(kind);

  // Primary series keep their kind in a combo chart; the secondary is always an unfilled dashed line.
  const apexSeries =
    other.length > 0
      ? [
          ...primary.map((s) => ({ ...s, type: isBar ? ("bar" as const) : (chartTypeFor(kind) as "area" | "line") })),
          ...other,
        ]
      : primary;

  const options: ApexOptions = {
    ...base,
    chart: {
      ...base.chart,
      type: chartType,
      stacked: kind === "stacked-bar",
      sparkline: { enabled: decorative },
    },
    series: apexSeries as ApexOptions["series"],
    stroke: {
      ...base.stroke,
      width: decorative ? 1.5 : 2,
      dashArray: [...primary.map(() => 0), ...other.map(() => 5)],
    },
    markers: {
      size: decorative ? 1.6 : categories.length <= 24 ? 2.5 : 0,
      strokeWidth: 0,
      hover: { size: decorative ? 1.6 : 3.5 },
    },
    fill: {
      ...base.fill,
      opacity: kind === "area" ? 0.12 : 0,
    },
    plotOptions: {
      bar: {
        columnWidth: "58%",
        borderRadius: 2,
        borderRadiusApplication: "end",
        borderRadiusWhenStacked: "last",
      },
    },
    legend: { ...base.legend, show: !decorative && other.length > 0 },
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
      ...(tickAmount ? { tickAmount } : {}),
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
    yaxis: {
      ...baseYAxis,
      show: !decorative,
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

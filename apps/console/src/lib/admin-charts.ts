import { bucketCount, seriesBuckets, type OverviewPayload, type OverviewWindow } from "@/lib/admin-overview";
import type { MoneyData } from "@/lib/admin-money";
import type { TrafficData } from "@/lib/admin-traffic";
import type { MachineData } from "@/lib/admin-machine";
import type { QueueData } from "@/lib/admin-queue";
import type { ResearchData } from "@/lib/admin-research";
import type { MarketData } from "@/lib/admin-market";
import type { SpendData } from "@/lib/admin-spend";
import type { PropertyPerformanceData } from "@/lib/property-performance";
import type { CompetitorsData } from "@/lib/competitors-read";
import { buildFeed, loadRegistry } from "@/lib/competitors";
import { ADMIN_DAILY_READERS, type AdminDailyData, type DailySeries } from "@/lib/admin-daily";
import { TABS, type TabId } from "@/lib/tabs";
import { formatDay, formatInteger, formatPercent, formatSpendUsd, formatUsdc } from "@/lib/admin-format";
import { PROVENANCE_LABELS, type ProvenanceLabel } from "@/lib/provenance";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";

/**
 * The `/charts` page's series model.
 *
 * **One reader per tab, no second query.** Every builder here takes the exact object its dashboard tab
 * renders (or a series field that reader now derives from the same rows), so a chart cannot count a
 * different population from the card above it. The builders are pure: a test can render every tab from
 * fixtures without a network, a database or a browser.
 *
 * A missing series is **not** an array of zeros. `emptyChart` has no points at all and the SVG primitives
 * draw nothing; the panel says `no series yet — recording since <date>` instead of a flat line at zero.
 */

export type ChartFormat = "integer" | "usdc" | "usd" | "spend" | "percent";

export interface ChartPoint {
  key: string;
  label: string;
  value: number | null;
}

export interface ChartSeries {
  key: string;
  label: string;
  points: ChartPoint[];
}

export interface ChartBar {
  key: string;
  label: string;
  value: number;
}

export interface ChartSpec {
  id: string;
  title: string;
  meaning: string;
  kind: "line" | "stacked-bars" | "bars";
  format: ChartFormat;
  series: ChartSeries[];
  bars: ChartBar[];
  window: string;
  asOf: string | null;
  n: number | null;
  nLabel?: string;
  source: string;
  /** Headline value/s printed beside the title; matches the dashboard tab's number where one exists. */
  valueText: string;
  valueRaw: number | null;
  latestText: string;
  latestRaw: number | null;
  peakText: string;
  minText: string;
  /** True only when at least one finite point/bar exists; false means draw nothing. */
  hasSeries: boolean;
  /** The sentence for an empty series, always `no series yet — recording since <date>`. */
  emptyText: string | null;
  recordingSince: string | null;
  note?: string;
}

export interface ScorecardSpec {
  id: string;
  label: string;
  value: string;
  raw: number | null;
  note?: string;
  detail?: string;
  unavailable?: string | null;
  asOf: string | null;
  window: string;
  n: number | null;
  spark?: ChartSeries;
  format?: ChartFormat;
}

export interface TabCharts {
  tab: TabId;
  label: string;
  window: string;
  asOf: string | null;
  scorecards: ScorecardSpec[];
  charts: ChartSpec[];
}

export function formatChartValue(value: number | null | undefined, format: ChartFormat): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  switch (format) {
    case "usdc":
      return formatUsdc(value);
    case "usd":
      return `$${formatInteger(value)}`;
    case "spend":
      return formatSpendUsd(value);
    case "percent":
      return formatPercent(value, 1);
    case "integer":
    default:
      return formatInteger(value);
  }
}

function dayKeyLabel(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-NZ", { month: "short", day: "2-digit", timeZone: "UTC" }).format(d);
}

function recordingDate(iso: string | null | undefined): string {
  return formatDay(iso ?? undefined);
}

function finiteValues(series: ChartSeries[]): number[] {
  const values: number[] = [];
  for (const line of series) {
    for (const point of line.points) {
      if (point.value !== null && Number.isFinite(point.value)) values.push(point.value);
    }
  }
  return values;
}

/** For line charts: the latest, peak and minimum measured value of the primary series. */
function lineStats(series: ChartSeries[]): { latest: number | null; peak: number | null; min: number | null } {
  const primary = series[0]?.points ?? [];
  const values = primary.map((point) => point.value).filter((value): value is number => value !== null && Number.isFinite(value));
  if (values.length === 0) return { latest: null, peak: null, min: null };
  return {
    latest: primary[primary.length - 1]?.value ?? values[values.length - 1] ?? null,
    peak: Math.max(...values),
    min: Math.min(...values),
  };
}

/** For stacked bars: the latest, peak and minimum bucket total across the series. */
function stackedStats(series: ChartSeries[]): { latest: number | null; peak: number | null; min: number | null } {
  const length = Math.max(0, ...series.map((line) => line.points.length));
  const totals: number[] = [];
  for (let index = 0; index < length; index++) {
    let sum = 0;
    let measured = false;
    for (const line of series) {
      const value = line.points[index]?.value;
      if (value !== null && value !== undefined && Number.isFinite(value)) {
        sum += value;
        measured = true;
      }
    }
    if (measured) totals.push(sum);
  }
  if (totals.length === 0) return { latest: null, peak: null, min: null };
  return { latest: totals[totals.length - 1]!, peak: Math.max(...totals), min: Math.min(...totals) };
}

function statsFor(kind: ChartSpec["kind"], series: ChartSeries[]): { latest: number | null; peak: number | null; min: number | null } {
  if (kind === "line") return lineStats(series);
  return stackedStats(series);
}

function finishChart(input: Omit<ChartSpec, "latestText" | "latestRaw" | "peakText" | "minText" | "hasSeries" | "emptyText" | "recordingSince"> & {
  latestRaw?: number | null;
  peakRaw?: number | null;
  minRaw?: number | null;
  recordingSince?: string | null;
  emptyText?: string | null;
}): ChartSpec {
  const hasSeries =
    input.bars.some((bar) => Number.isFinite(bar.value)) ||
    finiteValues(input.series).length > 0;
  const stats = input.kind === "bars"
    ? {
        latest: input.bars.length > 0 ? input.bars[input.bars.length - 1]!.value : null,
        peak: input.bars.length > 0 ? Math.max(...input.bars.map((bar) => bar.value)) : null,
        min: input.bars.length > 0 ? Math.min(...input.bars.map((bar) => bar.value)) : null,
      }
    : statsFor(input.kind, input.series);
  const latest = input.latestRaw !== undefined ? input.latestRaw : stats.latest;
  const peak = input.peakRaw !== undefined ? input.peakRaw : stats.peak;
  const min = input.minRaw !== undefined ? input.minRaw : stats.min;
  return {
    ...input,
    latestRaw: latest,
    latestText: formatChartValue(latest, input.format),
    peakText: formatChartValue(peak, input.format),
    minText: formatChartValue(min, input.format),
    hasSeries,
    recordingSince: input.recordingSince ?? null,
    emptyText: hasSeries
      ? null
      : input.emptyText ?? `no series yet — recording since ${recordingDate(input.recordingSince ?? input.asOf)}`,
  };
}

function emptyChart(input: {
  id: string;
  title: string;
  meaning: string;
  kind?: ChartSpec["kind"];
  format: ChartFormat;
  window: string;
  asOf: string | null;
  n: number | null;
  nLabel?: string;
  source: string;
  recordingSince: string | null;
  valueText?: string;
  note?: string;
  emptyText?: string;
}): ChartSpec {
  const since = input.recordingSince ?? input.asOf;
  return finishChart({
    id: input.id,
    title: input.title,
    meaning: input.meaning,
    kind: input.kind ?? "line",
    format: input.format,
    series: [],
    bars: [],
    window: input.window,
    asOf: input.asOf,
    n: input.n,
    ...(input.nLabel ? { nLabel: input.nLabel } : {}),
    source: input.source,
    valueText: input.valueText ?? "no series",
    valueRaw: null,
    peakRaw: null,
    minRaw: null,
    latestRaw: null,
    recordingSince: since,
    note: input.note,
    emptyText: input.emptyText ?? `no series yet — recording since ${recordingDate(since)}`,
  });
}

function lineSeries(key: string, label: string, points: ChartPoint[]): ChartSeries {
  return { key, label, points };
}

/** A daily rollup series on the requested window's UTC days; a day with no row stays null, never zero. */
function dailySeriesToChart(series: DailySeries, days: string[]): ChartSeries {
  const byDay = new Map(series.points.map((point) => [point.day, point.value]));
  return {
    key: series.key,
    label: series.label,
    points: days.map((day) => {
      const value = byDay.get(day);
      return { key: day, label: dayKeyLabel(day), value: value === undefined ? null : value };
    }),
  };
}

function latestDailyCaptured(seriesList: DailySeries[]): string | null {
  let best: string | null = null;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const series of seriesList) {
    for (const point of series.points) {
      const at = Date.parse(point.capturedAt);
      if (Number.isFinite(at) && at > bestAt) {
        bestAt = at;
        best = point.capturedAt;
      }
    }
  }
  return best;
}

/** Total across every measured point and series in the window (matches the stacked legend's sum). */
function sumSeriesValues(seriesList: DailySeries[]): number {
  let total = 0;
  for (const series of seriesList) {
    for (const point of series.points) {
      if (Number.isFinite(point.value)) total += point.value;
    }
  }
  return total;
}

function seriesFromValues(key: string, label: string, values: number[], labels: Array<{ key: string; label: string }>): ChartSeries {
  return {
    key,
    label,
    points: values.map((value, index) => ({
      key: labels[index]?.key ?? String(index),
      label: labels[index]?.label ?? String(index),
      value,
    })),
  };
}

function tabLabel(tab: TabId): string {
  return TABS.find((entry) => entry.id === tab)?.label ?? tab;
}

/* ── Now ───────────────────────────────────────────────────────────────────────────────────────────── */

const NOW_CHART_COPY: Record<string, string> = {
  paid_calls: "paid calls approved by the guard in each bucket",
  usdc_settled: "USDC value settled in each bucket",
  loop_closures: "backlog rows the loop closed in each bucket",
  guard_refusals: "calls the guard refused before signing in each bucket",
};

export function nowCharts(data: OverviewPayload): TabCharts {
  const now = Date.parse(data.generated_at);
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const pointCount = data.kpis[0]?.series.length || bucketCount(data.window);
  const buckets = seriesBuckets(data.window, safeNow, pointCount);
  const bucketWord = data.window === "24h" ? "hour" : "day";

  const scorecards: ScorecardSpec[] = data.kpis.map((kpi) => {
    const format: ChartFormat = kpi.key === "usdc_settled" ? "usdc" : "integer";
    const series = seriesFromValues(kpi.key, kpi.label, kpi.series, buckets);
    const available = kpi.value !== null && kpi.series.length > 0;
    return {
      id: `now-${kpi.key}`,
      label: kpi.label,
      value: kpi.value === null ? "not measured" : formatChartValue(kpi.value, format),
      raw: kpi.value,
      note: `${kpi.source}${kpi.note ? ` · ${kpi.note}` : ""}`,
      unavailable: kpi.value === null ? kpi.note ?? "the source did not answer" : null,
      asOf: kpi.computed_at,
      window: data.window,
      n: kpi.n,
      spark: available ? series : undefined,
      format,
    };
  });

  const charts: ChartSpec[] = data.kpis.map((kpi) => {
    const format: ChartFormat = kpi.key === "usdc_settled" ? "usdc" : "integer";
    const id = `now-${kpi.key}`;
    const title = `${kpi.label} / ${bucketWord}`;
    const meaning = NOW_CHART_COPY[kpi.key] ?? "a measurement from the overview read";
    if (kpi.value === null || kpi.series.length === 0) {
      return emptyChart({
        id,
        title,
        meaning,
        format,
        window: data.window,
        asOf: kpi.computed_at,
        n: kpi.n,
        source: kpi.source,
        recordingSince: data.generated_at,
        note: kpi.note,
      });
    }
    const series = [seriesFromValues(kpi.key, kpi.label, kpi.series, buckets)];
    return finishChart({
      id,
      title,
      meaning,
      kind: "line",
      format,
      series,
      bars: [],
      window: data.window,
      asOf: kpi.computed_at,
      n: kpi.n,
      source: kpi.source,
      valueText: formatChartValue(kpi.value, format),
      valueRaw: kpi.value,
      recordingSince: data.generated_at,
      note: kpi.note,
    });
  });

  return {
    tab: "now",
    label: tabLabel("now"),
    window: data.window,
    asOf: data.generated_at,
    scorecards,
    charts,
  };
}

/* ── Money ─────────────────────────────────────────────────────────────────────────────────────────── */

export function moneyCharts(data: MoneyData): TabCharts {
  const readOk = data.read.state === "ok";
  const paidOk = data.paid.state === "ok";
  const paidSum = Object.values(data.paid.counts).reduce((sum, value) => sum + value, 0);
  const paidNever = paidOk && paidSum === 0 && data.ever.paidCalls === false;
  const paidValue = paidOk ? (paidNever ? "never" : formatInteger(paidSum)) : "unknown";
  const now = Date.parse(data.readAt);
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const buckets = seriesBuckets(data.window, safeNow, data.daily.length || bucketCount(data.window));
  const labels = buckets.map((bucket) => ({ key: bucket.key, label: bucket.label }));
  const settlementValues = data.daily.map((point) => point.settlements);
  const paidTotalValues = data.daily.map((point) =>
    PROVENANCE_LABELS.reduce((sum, label) => sum + point.paidCallsBySource[label], 0),
  );
  const hasSettlements = readOk && (data.count ?? 0) > 0 && settlementValues.some((value) => value > 0);
  const hasPaid = paidOk && paidSum > 0 && paidTotalValues.some((value) => value > 0);

  const scorecards: ScorecardSpec[] = [
    {
      id: "money-settled-window",
      label: "Settled (window)",
      value: readOk ? formatInteger(data.count ?? 0) : "not measured",
      raw: data.count,
      note: readOk
        ? `settled calls · ${formatUsdc(data.volumeUsdc ?? 0)} USDC`
        : "events where decision = settled did not answer",
      unavailable: readOk ? null : "events source unavailable",
      asOf: data.read.asOf,
      window: data.window,
      n: data.read.n,
      spark: hasSettlements
        ? seriesFromValues("settled", "Settlements", settlementValues, labels)
        : undefined,
      format: "integer",
    },
    {
      id: "money-settled-usdc",
      label: "USDC settled (window)",
      value: readOk ? `${formatUsdc(data.volumeUsdc ?? 0)} USDC` : "not measured",
      raw: data.volumeUsdc,
      note: "value settled in this window",
      unavailable: readOk ? null : "events source unavailable",
      asOf: data.read.asOf,
      window: data.window,
      n: data.read.n,
      spark: hasSettlements
        ? seriesFromValues("settled-usdc", "USDC settled", data.daily.map((point) => point.settlementUsdc), labels)
        : undefined,
      format: "usdc",
    },
    {
      id: "money-paid-calls",
      label: "Paid calls (window)",
      value: paidValue,
      raw: paidOk ? paidSum : null,
      note: paidNever
        ? "never — no paid call has been recorded"
        : paidOk
          ? `paid calls (decision = pay) · ${formatInteger(paidSum)} in this window`
          : "paid calls could not be read — unknown, not zero",
      unavailable: paidOk ? null : "events where decision = pay unavailable",
      asOf: data.paid.asOf ?? data.read.asOf,
      window: data.window,
      n: data.paid.n,
      spark: hasPaid
        ? seriesFromValues("paid-total", "Paid calls", paidTotalValues, labels)
        : undefined,
      format: "integer",
    },
    {
      id: "money-provenance",
      label: "Provenance split",
      value: "4 labels",
      raw: null,
      note: "settled calls by events.source",
      detail: PROVENANCE_LABELS.map((label) => `${label} ${formatInteger(data.provenance.counts[label])}`).join(" · "),
      asOf: data.read.asOf,
      window: data.window,
      n: data.read.n,
      spark: hasSettlements
        ? seriesFromValues("provenance", "Settled", settlementValues, labels)
        : undefined,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (!hasSettlements) {
    charts.push(
      emptyChart({
        id: "money-settlements-day",
        title: "Settlements / day",
        meaning: "Settled events per UTC bucket in the window, from the same rows as the Money tab.",
        format: "integer",
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "settled rows",
        source: "events where decision = settled",
        recordingSince: data.readAt,
        note:
          !readOk
            ? "the events table did not answer, so no chart is drawn"
            : "0 settled rows in this window; no zero line is drawn",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "money-settlements-day",
        title: "Settlements / day",
        meaning: "Settled events per UTC bucket in the window, from the same rows as the Money tab.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("settled", "Settlements", settlementValues, labels)],
        bars: [],
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "settled rows",
        source: "events where decision = settled",
        valueText: formatInteger(data.count ?? 0),
        valueRaw: data.count,
        recordingSince: data.readAt,
      }),
    );
  }

  if (!hasPaid) {
    charts.push(
      emptyChart({
        id: "money-paid-calls-day",
        title: "Paid calls / day by provenance",
        meaning: "Paid events per UTC bucket, split by the four events.source labels in the same rows as the Money tab.",
        kind: "stacked-bars",
        format: "integer",
        window: data.window,
        asOf: data.paid.asOf ?? data.read.asOf,
        n: data.paid.n,
        nLabel: "paid rows",
        source: "events where decision = pay",
        recordingSince: data.readAt,
        note: paidOk ? "0 paid calls in this window; no zero line is drawn" : "the paid-call read did not answer",
      }),
    );
  } else {
    const series = PROVENANCE_LABELS.map((label: ProvenanceLabel) =>
      seriesFromValues(label, label, data.daily.map((point) => point.paidCallsBySource[label]), labels),
    );
    charts.push(
      finishChart({
        id: "money-paid-calls-day",
        title: "Paid calls / day by provenance",
        meaning: "Paid events per UTC bucket, split by the four events.source labels in the same rows as the Money tab.",
        kind: "stacked-bars",
        format: "integer",
        series,
        bars: [],
        window: data.window,
        asOf: data.paid.asOf ?? data.read.asOf,
        n: data.paid.n,
        nLabel: "paid rows",
        source: "events where decision = pay",
        valueText: formatInteger(paidSum),
        valueRaw: paidSum,
        recordingSince: data.readAt,
      }),
    );
  }

  return {
    tab: "money",
    label: tabLabel("money"),
    window: data.window,
    asOf: data.read.asOf ?? data.readAt,
    scorecards,
    charts,
  };
}

/* ── Traffic ──────────────────────────────────────────────────────────────────────────────────────── */

export function trafficCharts(data: TrafficData): TabCharts {
  const eventsOk = data.read.state === "ok";
  const now = Date.parse(data.readAt);
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const buckets = seriesBuckets(data.window, safeNow, data.daily.length || bucketCount(data.window));
  const labels = buckets.map((bucket) => ({ key: bucket.key, label: bucket.label }));
  const bucketWord = data.window === "24h" ? "hour" : "day";
  const dailyTotals = data.daily.map((point) => point.total);
  const weekly = data.downloads.weekly ?? [];
  const weeklyAvailable = weekly.length > 0 && data.downloads.measured > 0;
  const weeklyLabels = weekly.map((point) => ({ key: point.week, label: dayKeyLabel(point.week) }));
  const weeklySeries = weeklyAvailable
    ? [seriesFromValues("npm-weekly", "Above CI floor (includes our CI)", weekly.map((point) => point.aboveFloor), weeklyLabels)]
    : [];
  const weeklySum = weeklyAvailable ? weekly.reduce((sum, point) => sum + point.aboveFloor, 0) : null;
  const activeSources = PROVENANCE_LABELS.filter((label) => data.provenance[label] > 0).length;
  const propertyTotals = new Map<string, number>();
  for (const point of data.daily) {
    for (const [property, count] of Object.entries(point.byProperty)) {
      propertyTotals.set(property, (propertyTotals.get(property) ?? 0) + count);
    }
  }
  const propertyKeys = [...propertyTotals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key);
  const topProperties = propertyKeys.slice(0, 6);
  const restProperties = propertyKeys.slice(6);
  const hasEvents = eventsOk && (data.total ?? 0) > 0 && dailyTotals.some((value) => value > 0);

  const scorecards: ScorecardSpec[] = [
    {
      id: "traffic-requests",
      label: "Requests (window)",
      value: eventsOk ? formatInteger(data.total ?? 0) : "not measured",
      raw: data.total,
      note: "all events rows in the window, all four provenance labels",
      unavailable: eventsOk ? null : "events source unavailable",
      asOf: data.read.asOf,
      window: data.window,
      n: data.read.n,
      spark: hasEvents ? seriesFromValues("requests", "Requests", dailyTotals, labels) : undefined,
      format: "integer",
    },
    {
      id: "traffic-npm-12w",
      label: "npm installs · 12w",
      value: weeklyAvailable ? formatInteger(weeklySum ?? 0) : "not measured",
      raw: weeklySum,
      note: weeklyAvailable
        ? `above the CI floor, includes our CI · latest week ${formatInteger(weekly[weekly.length - 1]!.aboveFloor)}`
        : "npm downloads series did not answer",
      unavailable: weeklyAvailable ? null : "npm downloads source unavailable",
      asOf: data.downloads.readAt,
      window: "12 weeks",
      n: data.downloads.measured,
      spark: weeklySeries[0],
      format: "integer",
    },
    {
      id: "traffic-sources",
      label: "Sources",
      value: eventsOk ? formatInteger(activeSources) : "not measured",
      raw: eventsOk ? activeSources : null,
      note: eventsOk ? "provenance labels with at least one event" : "events source unavailable",
      detail: eventsOk
        ? PROVENANCE_LABELS.map((label) => `${label} ${formatInteger(data.provenance[label])}`).join(" · ")
        : undefined,
      unavailable: eventsOk ? null : "events source unavailable",
      asOf: data.read.asOf,
      window: data.window,
      n: data.read.n,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (!hasEvents) {
    charts.push(
      emptyChart({
        id: "traffic-requests-day-source",
        title: `Requests / ${bucketWord} by source`,
        meaning: "Requests per UTC bucket stacked by the four events.source labels, from the same rows as the Traffic tab.",
        kind: "stacked-bars",
        format: "integer",
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "events in window",
        source: "events · source",
        recordingSince: data.readAt,
        note: eventsOk ? "0 requests in this window" : "the events table did not answer",
      }),
    );
  } else {
    const series = PROVENANCE_LABELS.map((label) =>
      seriesFromValues(label, label, data.daily.map((point) => point.bySource[label]), labels),
    );
    charts.push(
      finishChart({
        id: "traffic-requests-day-source",
        title: `Requests / ${bucketWord} by source`,
        meaning: "Requests per UTC bucket stacked by the four events.source labels, from the same rows as the Traffic tab.",
        kind: "stacked-bars",
        format: "integer",
        series,
        bars: [],
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "events in window",
        source: "events · source",
        valueText: formatInteger(data.total ?? 0),
        valueRaw: data.total,
        recordingSince: data.readAt,
      }),
    );
  }

  if (!weeklyAvailable) {
    charts.push(
      emptyChart({
        id: "traffic-npm-weekly",
        title: "npm installs / week",
        meaning: "Weekly npm installs above the shared CI floor; every download figure includes our CI.",
        format: "integer",
        window: "12 weeks",
        asOf: data.downloads.readAt,
        n: data.downloads.measured,
        nLabel: "packages measured",
        source: "api.npmjs.org/downloads/range · above the CI floor",
        recordingSince: data.downloads.readAt,
        note: `includes our CI; ${data.downloads.floorPerWeek.toLocaleString("en-IN")}/wk floor subtracted per package`,
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "traffic-npm-weekly",
        title: "npm installs / week",
        meaning: "Weekly npm installs above the shared CI floor; every download figure includes our CI.",
        kind: "line",
        format: "integer",
        series: weeklySeries,
        bars: [],
        window: "12 weeks",
        asOf: data.downloads.readAt,
        n: data.downloads.measured,
        nLabel: "packages measured",
        source: "api.npmjs.org/downloads/range · above the CI floor",
        valueText: formatInteger(weekly[weekly.length - 1]!.aboveFloor),
        valueRaw: weekly[weekly.length - 1]!.aboveFloor,
        recordingSince: data.downloads.readAt,
        note: `includes our CI; ${data.downloads.floorPerWeek.toLocaleString("en-IN")}/wk floor subtracted per package`,
      }),
    );
  }

  if (!hasEvents || topProperties.length === 0) {
    charts.push(
      emptyChart({
        id: "traffic-requests-day-property",
        title: `Requests / ${bucketWord} by property`,
        meaning: "Requests per UTC bucket grouped by the property the events.tool belongs to.",
        kind: "stacked-bars",
        format: "integer",
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "events in window",
        source: "events · tool → property",
        recordingSince: data.readAt,
        note: eventsOk ? "0 requests in this window" : "the events table did not answer",
      }),
    );
  } else {
    const propertySeries = topProperties.map((property) =>
      seriesFromValues(
        property,
        property,
        data.daily.map((point) => point.byProperty[property] ?? 0),
        labels,
      ),
    );
    if (restProperties.length > 0) {
      propertySeries.push(
        seriesFromValues(
          "other",
          "other",
          data.daily.map((point) => restProperties.reduce((sum, property) => sum + (point.byProperty[property] ?? 0), 0)),
          labels,
        ),
      );
    }
    charts.push(
      finishChart({
        id: "traffic-requests-day-property",
        title: `Requests / ${bucketWord} by property`,
        meaning: "Requests per UTC bucket grouped by the property the events.tool belongs to.",
        kind: "stacked-bars",
        format: "integer",
        series: propertySeries,
        bars: [],
        window: data.window,
        asOf: data.read.asOf,
        n: data.read.n,
        nLabel: "events in window",
        source: "events · tool → property",
        valueText: formatInteger(data.total ?? 0),
        valueRaw: data.total,
        recordingSince: data.readAt,
      }),
    );
  }

  return {
    tab: "traffic",
    label: tabLabel("traffic"),
    window: data.window,
    asOf: data.read.asOf ?? data.readAt,
    scorecards,
    charts,
  };
}

/* ── Machine ──────────────────────────────────────────────────────────────────────────────────────── */

export function machineCharts(data: MachineData): TabCharts {
  /**
   * The Machine tab's series come from the one snapshot the tab already reads
   * (`admin_telemetry_snapshot`): host vitals from TM's `/proc` sample, and the hourly loop series
   * from the loop API rollup when it answered. A field that was not recorded stays "not measured" and
   * draws nothing; a measured value is drawn.
   */
  const snapshot = data.telemetryManager.state === "ok" ? data.telemetryManager.snapshot : null;
  const vitals = snapshot?.vitals ?? null;
  const loopHours = data.scheduler.state === "ok" && Array.isArray(data.scheduler.hours) ? [...data.scheduler.hours].reverse() : [];
  const sessionCount = data.scheduler.state === "ok" ? data.scheduler.sessionCount : null;
  const memFree = vitals?.memAvailMb ?? null;
  const load1 = vitals?.load1 ?? null;
  const oomKills = vitals?.oomKills ?? null;
  const vitalsAt = vitals?.at ?? data.readAt;
  const measured = (value: number | null) => (value === null ? "not measured" : formatInteger(value));
  const missingNote = "the Telemetry Manager snapshot has no host vitals recorded";

  const scorecards: ScorecardSpec[] = [
    {
      id: "machine-lanes",
      label: "Lanes in flight",
      value: sessionCount === null ? "not measured" : formatInteger(sessionCount),
      raw: sessionCount,
      note: "live sessions reported by the loop API",
      unavailable: sessionCount === null ? "loop API did not report live sessions" : null,
      asOf: data.scheduler.generatedAt ?? data.readAt,
      window: "current",
      n: sessionCount,
      format: "integer",
    },
    {
      id: "machine-mem",
      label: "Mem free",
      value: measured(memFree),
      raw: memFree,
      note: "host MemAvailable, from the Z440 vitals sample",
      unavailable: memFree === null ? missingNote : null,
      asOf: vitalsAt,
      window: "current",
      n: vitals?.memTotalMb ?? null,
      format: "integer",
    },
    {
      id: "machine-load",
      label: "Load",
      value: load1 === null ? "not measured" : `${load1}`,
      raw: load1,
      note: "host 1-minute load average",
      unavailable: load1 === null ? missingNote : null,
      asOf: vitalsAt,
      window: "current",
      n: null,
    },
    {
      id: "machine-oom",
      label: "OOM",
      value: measured(oomKills),
      raw: oomKills,
      note: "host OOM kills since boot (cumulative)",
      unavailable: oomKills === null ? missingNote : null,
      asOf: vitalsAt,
      window: "current",
      n: null,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (loopHours.length > 0) {
    const labels = loopHours.map((row) => ({ key: row.hour, label: row.hour.slice(11, 16) }));
    charts.push(
      finishChart({
        id: "machine-lanes-hourly",
        title: "Lanes per hour",
        meaning: "Lanes in flight for each hour, from the loop's own hourly rollup.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("lanes", "Peak lanes", loopHours.map((row) => row.max_concurrent_lanes ?? 0), labels)],
        bars: [],
        window: "24h",
        asOf: data.scheduler.generatedAt ?? data.readAt,
        n: loopHours.length,
        nLabel: "hours",
        source: "loop.loop_perf_hourly · max_concurrent_lanes",
        valueText: formatInteger(loopHours[loopHours.length - 1]?.max_concurrent_lanes ?? 0),
        valueRaw: loopHours[loopHours.length - 1]?.max_concurrent_lanes ?? null,
        recordingSince: data.readAt,
      }),
    );
  } else {
    charts.push(emptyChart({
      id: "machine-lanes-hourly", title: "Lanes per hour", meaning: "Lanes in flight for each hour.",
      format: "integer", window: "24h", asOf: data.readAt, n: null, source: "loop.loop_perf_hourly",
      recordingSince: data.readAt, note: "the loop API did not report hourly rollups",
    }));
  }
  charts.push(
    vitals && memFree !== null
      ? finishChart({
          id: "machine-mem-free", title: "Mem free", meaning: "Free host memory at the vitals sample.",
          kind: "bars", format: "integer",
          series: [], bars: [{ key: "avail", label: "MemAvailable MB", value: memFree }],
          window: "current", asOf: vitalsAt, n: vitals?.memTotalMb ?? null, nLabel: "MemTotal MB",
          source: "admin_telemetry_snapshot · vitals.memAvailMb",
          valueText: formatInteger(memFree), valueRaw: memFree, recordingSince: vitalsAt,
        })
      : emptyChart({
          id: "machine-mem-free", title: "Mem free", meaning: "Free host memory at the vitals sample.",
          format: "integer", window: "current", asOf: vitalsAt, n: null, source: "admin_telemetry_snapshot · vitals.memAvailMb",
          recordingSince: data.readAt, note: missingNote,
        }),
    vitals && load1 !== null
      ? finishChart({
          id: "machine-load", title: "Load", meaning: "Host 1-minute load average at the vitals sample.",
          kind: "bars", format: "integer",
          series: [], bars: [{ key: "load1", label: "load 1m", value: load1 }],
          window: "current", asOf: vitalsAt, n: null, source: "admin_telemetry_snapshot · vitals.load1",
          valueText: `${load1}`, valueRaw: load1, recordingSince: vitalsAt,
        })
      : emptyChart({
          id: "machine-load", title: "Load", meaning: "Host 1-minute load average at the vitals sample.",
          format: "integer", window: "current", asOf: vitalsAt, n: null, source: "admin_telemetry_snapshot · vitals.load1",
          recordingSince: data.readAt, note: missingNote,
        }),
    vitals && oomKills !== null
      ? finishChart({
          id: "machine-oom", title: "OOM (cumulative)", meaning: "Host OOM kills since boot.",
          kind: "bars", format: "integer",
          series: [], bars: [{ key: "oom", label: "OOM kills", value: oomKills }],
          window: "current", asOf: vitalsAt, n: null, source: "admin_telemetry_snapshot · vitals.oomKills",
          valueText: formatInteger(oomKills), valueRaw: oomKills, recordingSince: vitalsAt,
        })
      : emptyChart({
          id: "machine-oom", title: "OOM (cumulative)", meaning: "Host OOM kills since boot.",
          format: "integer", window: "current", asOf: vitalsAt, n: null, source: "admin_telemetry_snapshot · vitals.oomKills",
          recordingSince: data.readAt, note: missingNote,
        }),
  );

  return {
    tab: "machine",
    label: tabLabel("machine"),
    window: "current",
    asOf: data.telemetryManager.state === "ok" ? data.telemetryManager.readAt ?? data.readAt : data.readAt,
    scorecards,
    charts,
  };
}

/* ── Queue ────────────────────────────────────────────────────────────────────────────────────────── */

export function queueCharts(data: QueueData, daily?: AdminDailyData): TabCharts {
  const { telemetry, backlog, window } = data;
  const loopOk = telemetry.state === "ok";
  const backlogOk = backlog.state === "ok";
  const closurePoints = telemetry.closures.map((bucket) => ({
    key: bucket.key,
    label: dayKeyLabel(bucket.key),
    value: bucket.count,
  }));
  const closureTotal = closurePoints.reduce((sum, point) => sum + (point.value ?? 0), 0);
  const hasClosures = loopOk && closurePoints.length > 0 && closurePoints.some((point) => (point.value ?? 0) > 0);
  const stateTotal = telemetry.byState.reduce((sum, row) => sum + row.count, 0);
  const gated = backlog.openByGate.reduce((sum, row) => sum + row.count, 0);
  const oldestClaim = backlog.oldestClaim ?? null;
  const dailyDays = daily?.days ?? [];
  const queueDays = daily?.recordedDaysByFamily.queueStates ?? 0;
  const oldestDays = daily?.recordedDaysByFamily.oldestClaimAge ?? 0;
  const queueStateSeries = (daily?.queueStates ?? []).filter((series) => series.points.length > 0);
  const queueStateReady = queueDays >= 7 && queueStateSeries.length > 0;
  const oldestDaily = daily?.oldestClaimAge ?? null;
  const oldestClaimReady = oldestDays >= 7 && oldestDaily !== null && oldestDaily.points.length > 0;

  const scorecards: ScorecardSpec[] = [
    {
      id: "queue-open",
      label: "Open",
      value: backlogOk ? formatInteger(backlog.n ?? 0) : "not measured",
      raw: backlog.n,
      note: "open rows in backlog_rows",
      unavailable: backlogOk ? null : "backlog index unavailable",
      asOf: data.readAt,
      window,
      n: backlog.n,
      format: "integer",
    },
    {
      id: "queue-startable",
      label: "Startable",
      value: backlogOk ? formatInteger(backlog.claimableN ?? 0) : "not measured",
      raw: backlog.claimableN,
      note: "open rows with no live claim",
      unavailable: backlogOk ? null : "backlog index unavailable",
      asOf: data.readAt,
      window,
      n: backlog.claimableN,
      format: "integer",
    },
    {
      id: "queue-gated",
      label: "Gated",
      value: backlogOk ? formatInteger(gated) : "not measured",
      raw: backlogOk ? gated : null,
      note: "open rows blocked by a gate",
      unavailable: backlogOk ? null : "backlog index unavailable",
      asOf: data.readAt,
      window,
      n: backlog.n,
      format: "integer",
    },
    {
      id: "queue-oldest-claim",
      label: "Oldest claim",
      value: oldestClaim
        ? oldestClaim.ageDays === null
          ? "unknown"
          : `${formatInteger(oldestClaim.ageDays)}d`
        : backlogOk
          ? "none"
          : "not measured",
      raw: oldestClaim?.ageDays ?? null,
      note: oldestClaim
        ? `#${oldestClaim.id} ${oldestClaim.title} · claimed by ${oldestClaim.claimedBy}`
        : backlogOk
          ? "no active claim in backlog_rows"
          : "backlog index unavailable",
      unavailable: backlogOk ? null : "backlog index unavailable",
      asOf: data.readAt,
      window,
      n: oldestClaim ? 1 : 0,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (!hasClosures) {
    charts.push(
      emptyChart({
        id: "queue-closed-day",
        title: "Closed / day",
        meaning: "Items the loop closed on each UTC day of the window.",
        format: "integer",
        window,
        asOf: telemetry.generatedAt,
        n: telemetry.hoursCovered,
        nLabel: "hourly rows reported",
        source: "loop API /telemetry · hours[].closed_total",
        recordingSince: telemetry.generatedAt ?? data.readAt,
        note: loopOk ? "0 closures in this window" : "the loop API did not answer",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "queue-closed-day",
        title: "Closed / day",
        meaning: "Items the loop closed on each UTC day of the window.",
        kind: "line",
        format: "integer",
        series: [lineSeries("closed", "Closed", closurePoints)],
        bars: [],
        window,
        asOf: telemetry.generatedAt,
        n: telemetry.hoursCovered,
        nLabel: "hourly rows reported",
        source: "loop API /telemetry · hours[].closed_total",
        valueText: formatInteger(closureTotal),
        valueRaw: closureTotal,
        recordingSince: telemetry.generatedAt ?? data.readAt,
      }),
    );
  }

  if (!loopOk || telemetry.byState.length === 0) {
    charts.push(
      emptyChart({
        id: "queue-open-by-state",
        title: "Open by state (today)",
        meaning: "The loop's current queue states, as reported by its telemetry.",
        kind: "bars",
        format: "integer",
        window,
        asOf: telemetry.generatedAt,
        n: null,
        source: "loop API /telemetry · queue[]",
        recordingSince: telemetry.generatedAt ?? data.readAt,
        note: loopOk ? "no state counts reported" : "the loop API did not answer",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "queue-open-by-state",
        title: "Open by state (today)",
        meaning: "The loop's current queue states, as reported by its telemetry.",
        kind: "bars",
        format: "integer",
        series: [],
        bars: telemetry.byState.map((row) => ({ key: row.key, label: row.key, value: row.count })),
        window,
        asOf: telemetry.generatedAt,
        n: stateTotal,
        nLabel: "items",
        source: "loop API /telemetry · queue[]",
        valueText: formatInteger(stateTotal),
        valueRaw: stateTotal,
        recordingSince: telemetry.generatedAt ?? data.readAt,
      }),
    );
  }

  if (queueStateReady) {
    const stateSeries = queueStateSeries.map((series) => dailySeriesToChart(series, dailyDays));
    const windowTotal = sumSeriesValues(queueStateSeries);
    charts.push(
      finishChart({
        id: "queue-state-mix-day",
        title: "Queue state mix / day",
        meaning: "How many loop items sit in each queue state on each UTC day, from the daily rollup.",
        kind: "stacked-bars",
        format: "integer",
        series: stateSeries,
        bars: [],
        window,
        asOf: latestDailyCaptured(queueStateSeries) ?? daily?.readAt ?? data.readAt,
        n: Math.max(...queueStateSeries.map((series) => series.points.length)),
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.queueState.reader,
        valueText: formatInteger(windowTotal),
        valueRaw: windowTotal,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: "each day's row mirrors the Queue tab's open-by-state reader (loop.items grouped by state); legend and headline are window totals",
      }),
    );
  } else {
    charts.push(
      emptyChart({
        id: "queue-state-mix-day",
        title: "Queue state mix / day",
        meaning: "How many loop items sit in each queue state on each UTC day, from the daily rollup.",
        kind: "stacked-bars",
        format: "integer",
        window,
        asOf: daily?.readAt ?? data.readAt,
        n: queueDays > 0 ? queueDays : null,
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.queueState.reader,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: queueDays > 0 ? `recording queue state mix — ${queueDays} of 7 UTC days recorded` : "no admin_daily rows yet; recording since today",
      }),
    );
  }

  if (oldestClaimReady && oldestDaily) {
    charts.push(
      finishChart({
        id: "queue-oldest-claim-age",
        title: "Oldest-claim age",
        meaning: "How long the oldest live claim has been held, in minutes, per UTC day.",
        kind: "line",
        format: "integer",
        series: [dailySeriesToChart(oldestDaily, dailyDays)],
        bars: [],
        window,
        asOf: oldestDaily.latest?.capturedAt ?? daily?.readAt ?? data.readAt,
        n: oldestDaily.points.length,
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.oldestClaimAge.reader,
        valueText: `${formatInteger(Math.round(oldestDaily.latest?.value ?? 0))} min`,
        valueRaw: oldestDaily.latest?.value ?? null,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: "mirrors loop API /telemetry · merge_health.lanes.oldest_claim_minutes (live taken claims with an unexpired lease)",
      }),
    );
  } else {
    charts.push(
      emptyChart({
        id: "queue-oldest-claim-age",
        title: "Oldest-claim age",
        meaning: "How long the oldest live claim has been held, in minutes, per UTC day.",
        format: "integer",
        window,
        asOf: daily?.readAt ?? data.readAt,
        n: oldestDays > 0 ? oldestDays : null,
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.oldestClaimAge.reader,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: oldestDays > 0 ? `recording oldest-claim age — ${oldestDays} of 7 UTC days recorded` : "no admin_daily rows yet; recording since today",
      }),
    );
  }

  return {
    tab: "queue",
    label: tabLabel("queue"),
    window,
    asOf: data.readAt,
    scorecards,
    charts,
  };
}

/* ── Research ─────────────────────────────────────────────────────────────────────────────────────── */

export function researchCharts(data: ResearchData): TabCharts {
  const readOk = data.read.state === "ok";
  const now = Date.parse(data.readAt);
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const buckets = seriesBuckets(data.window, safeNow, data.daily.length || bucketCount(data.window));
  const labels = buckets.map((bucket) => ({ key: bucket.key, label: bucket.label }));
  const statusCount = (status: string) => data.statusMix.find((row) => row.key === status)?.count ?? 0;
  const openCount = readOk ? statusCount("open") : null;
  const answeredCount = readOk ? statusCount("answered") : null;
  const closedValues = data.daily.map((point) => point.closed);
  const rowsValues = data.daily.map((point) => point.rowsFiled);
  const depthValues = data.daily.map((point) => point.queueDepth);
  const hasClosed = readOk && (data.closedInWindow ?? 0) > 0 && closedValues.some((value) => value > 0);
  const hasDepth = readOk && depthValues.some((value) => value > 0);

  const scorecards: ScorecardSpec[] = [
    {
      id: "research-queued",
      label: "Queued",
      value: readOk ? formatInteger(data.n ?? 0) : "not measured",
      raw: data.n,
      note: "subjects in research_seeds",
      unavailable: readOk ? null : "research_seeds unavailable",
      asOf: data.asOf,
      window: data.window,
      n: data.n,
      format: "integer",
    },
    {
      id: "research-pickable",
      label: "Pickable",
      value: openCount === null ? "not measured" : formatInteger(openCount),
      raw: openCount,
      note: "open subjects waiting for a decision",
      unavailable: readOk ? null : "research_seeds unavailable",
      asOf: data.asOf,
      window: data.window,
      n: data.n,
      format: "integer",
    },
    {
      id: "research-answered",
      label: "Answered",
      value: answeredCount === null ? "not measured" : formatInteger(answeredCount),
      raw: answeredCount,
      note: "subjects with status answered",
      unavailable: readOk ? null : "research_seeds unavailable",
      asOf: data.asOf,
      window: data.window,
      n: data.n,
      format: "integer",
    },
    {
      id: "research-closed-window",
      label: `Closed (${data.window})`,
      value: readOk ? formatInteger(data.closedInWindow ?? 0) : "not measured",
      raw: data.closedInWindow,
      note: "answered or rejected in this window",
      unavailable: readOk ? null : "research_seeds unavailable",
      asOf: data.asOf,
      window: data.window,
      n: data.closedInWindow,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (!hasClosed) {
    charts.push(
      emptyChart({
        id: "research-closed-day",
        title: "Subjects closed / day",
        meaning: "Subjects that reached a decision (answered or rejected) per UTC bucket.",
        format: "integer",
        window: data.window,
        asOf: data.asOf,
        n: data.closedInWindow,
        nLabel: "closed in window",
        source: "research_seeds · updated_at",
        recordingSince: data.readAt,
        note: readOk ? "no subject closed in this window" : "research_seeds did not answer",
      }),
    );
    charts.push(
      emptyChart({
        id: "research-rows-filed-day",
        title: "Rows filed / day",
        meaning: "Backlog rows produced by subjects closed in each UTC bucket.",
        format: "integer",
        window: data.window,
        asOf: data.asOf,
        n: data.closedInWindow,
        nLabel: "closed subjects",
        source: "research_seeds · produced_rows",
        recordingSince: data.readAt,
        note: readOk ? "no subject closed in this window" : "research_seeds did not answer",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "research-closed-day",
        title: "Subjects closed / day",
        meaning: "Subjects that reached a decision (answered or rejected) per UTC bucket.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("closed", "Closed", closedValues, labels)],
        bars: [],
        window: data.window,
        asOf: data.asOf,
        n: data.closedInWindow,
        nLabel: "closed in window",
        source: "research_seeds · updated_at",
        valueText: formatInteger(data.closedInWindow ?? 0),
        valueRaw: data.closedInWindow,
        recordingSince: data.readAt,
      }),
    );
    charts.push(
      finishChart({
        id: "research-rows-filed-day",
        title: "Rows filed / day",
        meaning: "Backlog rows produced by subjects closed in each UTC bucket.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("rows", "Rows filed", rowsValues, labels)],
        bars: [],
        window: data.window,
        asOf: data.asOf,
        n: data.closedInWindow,
        nLabel: "closed subjects",
        source: "research_seeds · produced_rows",
        valueText: formatInteger(data.rowsFiled ?? 0),
        valueRaw: data.rowsFiled,
        recordingSince: data.readAt,
      }),
    );
  }

  if (!hasDepth) {
    charts.push(
      emptyChart({
        id: "research-queue-depth",
        title: "Queue depth",
        meaning: "Open research subjects at the end of each UTC bucket.",
        format: "integer",
        window: data.window,
        asOf: data.asOf,
        n: data.n,
        nLabel: "subjects",
        source: "research_seeds · status = open",
        recordingSince: data.readAt,
        note: readOk ? "no open subject in this window" : "research_seeds did not answer",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "research-queue-depth",
        title: "Queue depth",
        meaning: "Open research subjects at the end of each UTC bucket.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("depth", "Queue depth", depthValues, labels)],
        bars: [],
        window: data.window,
        asOf: data.asOf,
        n: data.n,
        nLabel: "subjects",
        source: "research_seeds · status = open",
        valueText: openCount === null ? "—" : formatInteger(openCount),
        valueRaw: openCount,
        recordingSince: data.readAt,
      }),
    );
  }

  return {
    tab: "research",
    label: tabLabel("research"),
    window: data.window,
    asOf: data.asOf ?? data.readAt,
    scorecards,
    charts,
  };
}

/* ── Market ──────────────────────────────────────────────────────────────────────────────────────── */

export function marketCharts(data: MarketData): TabCharts {
  const history = data.series;
  const latest = history.length > 0 ? history[history.length - 1]! : null;
  const labels = history.map((point) => ({ key: point.at, label: dayKeyLabel(point.at) }));
  const window = `${data.windowSpread.window || "7 days"} capture series (window control does not apply)`;
  const providersSeries = history.map((point) => point.providers);
  const payersSeries = history.map((point) => point.payers);
  const transfersSeries = history.map((point) => point.transfers7d);
  const countedSeries = history.map((point) => point.incomeCountedUsd);
  const naiveSeries = history.map((point) => point.incomeNaiveUsd);
  const top10Series = history.map((point) => point.top10Share);
  const hasHistory = history.length > 0;

  const scorecards: ScorecardSpec[] = [
    {
      id: "market-providers",
      label: "Providers",
      value: latest?.providers !== null && latest?.providers !== undefined ? formatInteger(latest.providers) : "not measured",
      raw: latest?.providers ?? null,
      note: "providers in the observatory capture",
      unavailable: hasHistory ? null : "no committed capture series",
      asOf: latest?.at ?? data.readAt,
      window,
      n: latest?.providers ?? data.windowSpread.n,
      spark: hasHistory ? seriesFromValues("providers", "Providers", providersSeries.map((v) => v ?? 0), labels) : undefined,
      format: "integer",
    },
    {
      id: "market-payers",
      label: "Payers",
      value: latest?.payers !== null && latest?.payers !== undefined ? formatInteger(latest.payers) : "not measured",
      raw: latest?.payers ?? null,
      note: "distinct payer addresses · 7d",
      unavailable: hasHistory ? null : "no committed capture series",
      asOf: latest?.at ?? data.readAt,
      window,
      n: latest?.payers ?? null,
      spark: hasHistory ? seriesFromValues("payers", "Payers", payersSeries.map((v) => v ?? 0), labels) : undefined,
      format: "integer",
    },
    {
      id: "market-transfers",
      label: "Transfers · 7d",
      value: latest?.transfers7d !== null && latest?.transfers7d !== undefined ? formatInteger(latest.transfers7d) : "not measured",
      raw: latest?.transfers7d ?? null,
      note: `observatory-reported USDC transfers · 7d — ${TRANSFERS_DEFINITION_CORE}`,
      unavailable: hasHistory ? null : "no committed capture series",
      asOf: latest?.at ?? data.readAt,
      window,
      n: latest?.transfers7d ?? null,
      spark: hasHistory ? seriesFromValues("transfers", "Transfers 7d", transfersSeries.map((v) => v ?? 0), labels) : undefined,
      format: "integer",
    },
    {
      id: "market-income",
      label: "Counted income · 7d",
      value:
        latest?.incomeCountedUsd !== null && latest?.incomeCountedUsd !== undefined
          ? `$${formatInteger(latest.incomeCountedUsd)}`
          : "not measured",
      raw: latest?.incomeCountedUsd ?? null,
      note: "7d counted income (outlier excluded)",
      unavailable: hasHistory ? null : "no committed capture series",
      asOf: latest?.at ?? data.readAt,
      window,
      n: latest?.incomeCountedUsd ?? null,
      spark: hasHistory ? seriesFromValues("income", "Counted income", countedSeries.map((v) => v ?? 0), labels) : undefined,
      format: "usd",
    },
  ];

  const charts: ChartSpec[] = [];
  const addLine = (
    id: string,
    title: string,
    meaning: string,
    format: ChartFormat,
    values: number[],
    valueText: string,
    valueRaw: number | null,
    source: string,
    note?: string,
  ) => {
    if (!hasHistory || values.every((value) => !Number.isFinite(value))) {
      charts.push(
        emptyChart({
          id,
          title,
          meaning,
          format,
          window,
          asOf: latest?.at ?? data.readAt,
          n: history.length || null,
          nLabel: "captures",
          source,
          recordingSince: data.readAt,
          note: note ?? "no committed capture series",
        }),
      );
      return;
    }
    charts.push(
      finishChart({
        id,
        title,
        meaning,
        kind: "line",
        format,
        series: [seriesFromValues(id, title, values, labels)],
        bars: [],
        window,
        asOf: latest?.at ?? data.readAt,
        n: history.length,
        nLabel: "captures",
        source,
        valueText,
        valueRaw,
        recordingSince: data.readAt,
        note,
      }),
    );
  };

  addLine(
    "market-providers-series",
    "Providers over captures",
    "Providers counted in each committed observatory capture.",
    "integer",
    providersSeries.map((value) => value ?? Number.NaN),
    latest?.providers !== null && latest?.providers !== undefined ? formatInteger(latest.providers) : "—",
    latest?.providers ?? null,
    "market-observatory.generated.json · history",
  );
  addLine(
    "market-payers-series",
    "Payers over captures",
    "Distinct payer addresses in each committed observatory capture.",
    "integer",
    payersSeries.map((value) => value ?? Number.NaN),
    latest?.payers !== null && latest?.payers !== undefined ? formatInteger(latest.payers) : "—",
    latest?.payers ?? null,
    "market-observatory.generated.json · history",
  );
  addLine(
    "market-transfers-series",
    "Transfers 7d over captures",
    "Observatory-reported 7-day transfers in each capture.",
    "integer",
    transfersSeries.map((value) => value ?? Number.NaN),
    latest?.transfers7d !== null && latest?.transfers7d !== undefined ? formatInteger(latest.transfers7d) : "—",
    latest?.transfers7d ?? null,
    "market-observatory.generated.json · history",
    TRANSFERS_DEFINITION_CORE,
  );

  if (!hasHistory || countedSeries.every((value) => value === null)) {
    charts.push(
      emptyChart({
        id: "market-income-series",
        title: "Counted vs naive income",
        meaning: "Counted 7-day income (outlier excluded) beside the naive sum for each capture.",
        format: "usd",
        window,
        asOf: latest?.at ?? data.readAt,
        n: history.length || null,
        nLabel: "captures",
        source: "market-observatory.generated.json · history",
        recordingSince: data.readAt,
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "market-income-series",
        title: "Counted vs naive income",
        meaning: "Counted 7-day income (outlier excluded) beside the naive sum for each capture.",
        kind: "line",
        format: "usd",
        series: [
          seriesFromValues("counted", "Counted", countedSeries.map((value) => value ?? Number.NaN), labels),
          seriesFromValues("naive", "Naive", naiveSeries.map((value) => value ?? Number.NaN), labels),
        ],
        bars: [],
        window,
        asOf: latest?.at ?? data.readAt,
        n: history.length,
        nLabel: "captures",
        source: "market-observatory.generated.json · history",
        valueText: latest?.incomeCountedUsd !== null && latest?.incomeCountedUsd !== undefined ? `$${formatInteger(latest.incomeCountedUsd)}` : "—",
        valueRaw: latest?.incomeCountedUsd ?? null,
        recordingSince: data.readAt,
        note:
          latest
            ? `latest counted $${formatInteger(latest.incomeCountedUsd ?? 0)} · naive $${formatInteger(latest.incomeNaiveUsd ?? 0)}`
            : undefined,
      }),
    );
  }

  addLine(
    "market-top10-series",
    "Top-10 share over captures",
    "Share of transfers held by the top 10 payees in each capture.",
    "percent",
    top10Series.map((value) => value ?? Number.NaN),
    latest?.top10Share !== null && latest?.top10Share !== undefined ? formatPercent(latest.top10Share, 1) : "—",
    latest?.top10Share ?? null,
    "market-observatory.generated.json · history",
  );

  return {
    tab: "market",
    label: tabLabel("market"),
    window,
    asOf: latest?.at ?? data.readAt,
    scorecards,
    charts,
  };
}

/* ── Spend ───────────────────────────────────────────────────────────────────────────────────────── */

export function spendCharts(data: SpendData): TabCharts {
  const readOk = data.read.state === "ok";
  const windowLabel = "7d (UTC)";
  const dayLabels = data.days.map((day) => ({ key: day.day, label: dayKeyLabel(day.day) }));
  const dayUsdValues = data.days.map((day) => day.usd);
  const dayCallsValues = data.days.map((day) => day.calls);
  const hasSpend = readOk && data.totalCalls > 0 && data.totalUsd !== null;
  const hasCalls = readOk && data.totalCalls > 0;
  const quoteAgeHours =
    data.pricingReadAt === null
      ? null
      : Math.max(0, Math.round((Date.parse(data.readAt) - Date.parse(data.pricingReadAt)) / 3_600_000));

  const scorecards: ScorecardSpec[] = [
    {
      id: "spend-today",
      label: "Today $ (UTC)",
      value: readOk
        ? data.today.calls === 0
          ? "— (no calls today)"
          : formatSpendUsd(data.today.usd)
        : "not measured",
      raw: data.today.usd,
      note: readOk
        ? `${formatInteger(data.today.calls)} calls · ${formatInteger(data.today.unpriced)} unpriced · excludes agent turns`
        : "spend ledger unavailable",
      unavailable: readOk ? null : "spend ledger unavailable",
      asOf: data.read.asOf,
      window: "today (UTC)",
      n: data.today.calls,
      format: "spend",
    },
    {
      id: "spend-7d",
      label: "7d $",
      value: readOk ? formatSpendUsd(data.totalUsd) : "not measured",
      raw: data.totalUsd,
      note: "priced spend · a floor, not a bill · excludes agent turns",
      unavailable: readOk ? null : "spend ledger unavailable",
      asOf: data.read.asOf,
      window: windowLabel,
      n: data.totalCalls,
      spark: hasSpend
        ? seriesFromValues("spend", "Priced spend", dayUsdValues.map((value) => value ?? 0), dayLabels)
        : undefined,
      format: "spend",
    },
    {
      id: "spend-calls",
      label: "Calls",
      value: readOk ? formatInteger(data.totalCalls) : "not measured",
      raw: data.totalCalls,
      note: "calls in the ledger · priced and unpriced",
      unavailable: readOk ? null : "spend ledger unavailable",
      asOf: data.read.asOf,
      window: windowLabel,
      n: data.totalCalls,
      spark: hasCalls ? seriesFromValues("calls", "Calls", dayCallsValues, dayLabels) : undefined,
      format: "integer",
    },
    {
      id: "spend-unpriced",
      label: "Unpriced",
      value: readOk ? formatInteger(data.unpricedTotal) : "not measured",
      raw: data.unpricedTotal,
      note: "calls recorded without a quoted price",
      unavailable: readOk ? null : "spend ledger unavailable",
      asOf: data.read.asOf,
      window: windowLabel,
      n: data.totalCalls,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (!hasSpend) {
    charts.push(
      emptyChart({
        id: "spend-day-model",
        title: "Spend / day (UTC, stacked by model)",
        meaning: "Priced spend per UTC day stacked by provider/model; unpriced calls are excluded and counted in the note.",
        kind: "stacked-bars",
        format: "spend",
        window: windowLabel,
        asOf: data.read.asOf,
        n: data.totalCalls,
        nLabel: "calls",
        source: "loop.spend · priced rows by model",
        recordingSince: data.readAt,
        note: readOk ? "no priced call in this window" : "the spend ledger did not answer",
      }),
    );
  } else {
    const chosenModels = data.models.slice(0, 6).map((model) => `${model.provider}/${model.model}`);
    const restModels = new Set(data.models.slice(6).map((model) => `${model.provider}/${model.model}`));
    const modelSeries: ChartSeries[] = chosenModels.map((key) => {
      const entry = data.models.find((model) => `${model.provider}/${model.model}` === key)!;
      const points: ChartPoint[] = data.days.map((day, index) => {
        const dayModels = data.dailyModels.find((entryDay) => entryDay.day === day.day);
        const found = dayModels?.models.find((model) => model.key === key);
        return {
          key: day.day,
          label: dayLabels[index]!.label,
          value: found ? found.usd : 0,
        };
      });
      return { key, label: `${entry.provider}/${entry.model}`, points };
    });
    if (restModels.size > 0) {
      const points: ChartPoint[] = data.days.map((day, index) => {
        const dayModels = data.dailyModels.find((entryDay) => entryDay.day === day.day);
        let sum = 0;
        let priced = false;
        for (const model of dayModels?.models ?? []) {
          if (!restModels.has(model.key) || model.usd === null) continue;
          sum += model.usd;
          priced = true;
        }
        return { key: day.day, label: dayLabels[index]!.label, value: priced ? sum : 0 };
      });
      modelSeries.push({ key: "other", label: "other", points });
    }
    charts.push(
      finishChart({
        id: "spend-day-model",
        title: "Spend / day (UTC, stacked by model)",
        meaning: "Priced spend per UTC day stacked by provider/model; unpriced calls are excluded and counted in the note.",
        kind: "stacked-bars",
        format: "spend",
        series: modelSeries,
        bars: [],
        window: windowLabel,
        asOf: data.read.asOf,
        n: data.totalCalls,
        nLabel: "calls",
        source: "loop.spend · priced rows by model",
        valueText: formatSpendUsd(data.totalUsd),
        valueRaw: data.totalUsd,
        recordingSince: data.readAt,
        note:
          data.unpricedTotal > 0
            ? `${formatInteger(data.unpricedTotal)} of ${formatInteger(data.totalCalls)} calls are unpriced and are not drawn`
            : `price quote ${quoteAgeHours === null ? "not stated" : `${quoteAgeHours}h old`}`,
      }),
    );
  }

  if (!hasCalls) {
    charts.push(
      emptyChart({
        id: "spend-calls-day",
        title: "Calls / day (UTC)",
        meaning: "Ledger calls per UTC day, priced and unpriced together.",
        format: "integer",
        window: windowLabel,
        asOf: data.read.asOf,
        n: data.totalCalls,
        nLabel: "calls",
        source: "loop.spend · all rows",
        recordingSince: data.readAt,
        note: readOk ? "no spend recorded in these seven days" : "the spend ledger did not answer",
      }),
    );
  } else {
    charts.push(
      finishChart({
        id: "spend-calls-day",
        title: "Calls / day (UTC)",
        meaning: "Ledger calls per UTC day, priced and unpriced together.",
        kind: "line",
        format: "integer",
        series: [seriesFromValues("calls", "Calls", dayCallsValues, dayLabels)],
        bars: [],
        window: windowLabel,
        asOf: data.read.asOf,
        n: data.totalCalls,
        nLabel: "calls",
        source: "loop.spend · all rows",
        valueText: formatInteger(data.totalCalls),
        valueRaw: data.totalCalls,
        recordingSince: data.readAt,
      }),
    );
  }

  return {
    tab: "spend",
    label: tabLabel("spend"),
    window: windowLabel,
    asOf: data.read.asOf ?? data.readAt,
    scorecards,
    charts,
  };
}

/* ── Properties ──────────────────────────────────────────────────────────────────────────────────── */

export function propertiesCharts(data: PropertyPerformanceData, daily?: AdminDailyData): TabCharts {
  const scorecards: ScorecardSpec[] = data.rows.map((row) => {
    const numeric = row.metrics.find((metric) => metric.state === "measured" && metric.numeric);
    const stateFact = row.metrics.find((metric) => metric.state === "measured");
    const chosen = numeric ?? stateFact;
    return {
      id: `property-${row.domain}`,
      label: row.domain,
      value: chosen?.value ?? "no measurement",
      raw: null,
      note: chosen ? `${chosen.label} · ${chosen.note}` : "no measured number — see the Properties tab",
      unavailable: chosen ? null : "no measurement",
      detail: `${row.metrics.length} fields · as of ${row.asOf}`,
      asOf: row.asOf,
      window: "current read",
      n: row.metrics.length,
      format: "integer",
    };
  });

  const dailyWindow = daily?.window ?? "7d";
  const dailyDays = daily?.days ?? [];
  const propertyTrafficSeries = (daily?.propertyTraffic ?? []).filter((series) => series.points.length > 0);
  const propertyDays = daily?.recordedDaysByFamily.propertyTraffic ?? 0;
  const propertyTrafficReady = propertyDays >= 7 && propertyTrafficSeries.length > 0;

  const charts: ChartSpec[] = [];
  if (propertyTrafficReady) {
    const series = propertyTrafficSeries.map((entry) => dailySeriesToChart(entry, dailyDays));
    const windowTotal = sumSeriesValues(propertyTrafficSeries);
    charts.push(
      finishChart({
        id: "properties-requests-day",
        title: "Requests / day per property",
        meaning: "Daily requests each property served, from the shared events reader by tool prefix.",
        kind: "stacked-bars",
        format: "integer",
        series,
        bars: [],
        window: dailyWindow,
        asOf: latestDailyCaptured(propertyTrafficSeries) ?? daily?.readAt ?? data.readAt,
        n: Math.max(...propertyTrafficSeries.map((entry) => entry.points.length)),
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.propertyTraffic.reader,
        valueText: formatInteger(windowTotal),
        valueRaw: windowTotal,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: "the six property rows sum to the Traffic tab's events total for the same UTC day; legend and headline are window totals",
      }),
    );
  } else {
    charts.push(
      emptyChart({
        id: "properties-requests-day",
        title: "Requests / day per property",
        meaning: "Daily requests each property served, from the shared events reader by tool prefix.",
        kind: "stacked-bars",
        format: "integer",
        window: dailyWindow,
        asOf: daily?.readAt ?? data.readAt,
        n: propertyDays > 0 ? propertyDays : null,
        nLabel: "days recorded",
        source: ADMIN_DAILY_READERS.propertyTraffic.reader,
        recordingSince: daily?.recordingSince ?? data.readAt,
        note: propertyDays > 0 ? `recording property traffic — ${propertyDays} of 7 UTC days recorded` : "no admin_daily rows yet; recording since today",
      }),
    );
  }

  charts.push(
    emptyChart({
      id: "properties-deploys-day",
      title: "Deploys / day",
      meaning: "Deploys per day per property, from the deploy ledger.",
      format: "integer",
      window: "current read",
      asOf: data.readAt,
      n: null,
      source: "deploys.jsonl (not reachable from the Worker)",
      recordingSince: data.readAt,
      note: "the deploy ledger is not reachable from the Worker, so no deploy series is drawn",
    }),
  );

  return {
    tab: "properties",
    label: tabLabel("properties"),
    window: "current read",
    asOf: data.readAt,
    scorecards,
    charts,
  };
}


/* ── Competitors (#1182) ─────────────────────────────────────────────────────────────────────────── */

export function competitorsCharts(data: CompetitorsData): TabCharts {
  const feedOk = data.feed.state === "ok";
  const snapshotsOk = data.snapshots.state === "ok";
  const registry = loadRegistry();
  const feed = feedOk ? buildFeed(data.feed.value, registry.competitors, data.readAt, 7) : [];
  const snapshots = snapshotsOk ? data.snapshots.value : null;
  const gradeCounts = new Map<string, number>();
  for (const row of feed) gradeCounts.set(row.classification, (gradeCounts.get(row.classification) ?? 0) + 1);

  const scorecards: ScorecardSpec[] = [
    {
      id: "competitors-changes-week",
      label: "Changes (last 7 days)",
      value: feedOk ? formatInteger(feed.length) : "unknown",
      raw: feedOk ? feed.length : null,
      note: "appended competitor_changes events in the last seven days",
      unavailable: feedOk ? null : "competitor change feed unavailable",
      asOf: data.readAt,
      window: "last 7 days",
      n: feedOk ? feed.length : null,
      format: "integer",
    },
    {
      id: "competitors-snapshots",
      label: "Immutable snapshots stored",
      value: snapshots ? formatInteger(snapshots.count) : "unknown",
      raw: snapshots?.count ?? null,
      note: "one row per new sha256 of the fetched bytes; never updated",
      unavailable: snapshots ? null : "competitor snapshot store unavailable",
      asOf: snapshots?.asOf ?? null,
      window: "all captures",
      n: snapshots?.count ?? null,
      format: "integer",
    },
    {
      id: "competitors-registry",
      label: "Registry competitors",
      value: formatInteger(registry.competitors.length),
      raw: registry.competitors.length,
      note: "hand-seeded, capped at 30, three tiers",
      asOf: null,
      window: "registry as seeded",
      n: registry.competitors.length,
      format: "integer",
    },
  ];

  const charts: ChartSpec[] = [];
  if (feedOk && feed.length > 0) {
    charts.push(
      finishChart({
        id: "competitors-changes-grade",
        title: "Changes by evidence grade",
        meaning: "Appended change events in the last seven days, split by grade: A fetched dependency/tag/changelog, B their own notes, C third-party.",
        kind: "bars",
        format: "integer",
        series: [],
        bars: (["A", "B", "C"] as const).map((grade) => ({
          key: grade,
          label: grade,
          value: gradeCounts.get(grade) ?? 0,
        })),
        window: "last 7 days",
        asOf: data.readAt,
        n: feed.length,
        nLabel: "changes",
        source: "competitor_changes · appended events",
        valueText: formatInteger(feed.length),
        valueRaw: feed.length,
        note: "a C-grade row is stored unverified and never asserted as fact",
      }),
    );
  } else {
    charts.push(
      emptyChart({
        id: "competitors-changes-grade",
        title: "Changes by evidence grade",
        meaning: "Appended change events in the last seven days, split by grade: A fetched dependency/tag/changelog, B their own notes, C third-party.",
        kind: "bars",
        format: "integer",
        window: "last 7 days",
        asOf: feedOk ? data.readAt : null,
        n: feedOk ? 0 : null,
        nLabel: "changes",
        source: "competitor_changes · appended events",
        recordingSince: data.readAt,
        note: feedOk ? "no competitor change was appended in the last seven days" : "the competitor change feed did not answer",
      }),
    );
  }

  return {
    tab: "competitors",
    label: tabLabel("competitors"),
    window: "last 7 days",
    asOf: data.readAt,
    scorecards,
    charts,
  };
}

export function buildTabCharts(tab: TabId, data: unknown, daily?: AdminDailyData): TabCharts {
  switch (tab) {
    case "now":
      return nowCharts(data as OverviewPayload);
    case "traffic":
      return trafficCharts(data as TrafficData);
    case "machine":
      return machineCharts(data as MachineData);
    case "queue":
      return queueCharts(data as QueueData, daily);
    case "research":
      return researchCharts(data as ResearchData);
    case "market":
      return marketCharts(data as MarketData);
    case "money":
      return moneyCharts(data as MoneyData);
    case "spend":
      return spendCharts(data as SpendData);
    case "properties":
      return propertiesCharts(data as PropertyPerformanceData, daily);
    case "competitors":
      return competitorsCharts(data as CompetitorsData);
  }
}


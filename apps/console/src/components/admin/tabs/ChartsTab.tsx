import { BarChart } from "@/components/admin/BarChart";
import { LineChart, StackedBarChart } from "@/components/admin/LineChart";
import { Sparkline } from "@/components/admin/Sparkline";
import { PanelGrid } from "@/components/admin/tabs/parts";
import type { ChartSpec, ScorecardSpec, TabCharts } from "@/lib/admin-charts";
import { formatChartValue } from "@/lib/admin-charts";
import { formatInteger, formatNzt } from "@/lib/admin-format";

/**
 * The `/charts` body: one scorecard strip per tab, then the chart grid.
 *
 * Every chart carries its own title, value(s), window, as-of and n. A chart with no series prints
 * `no series yet — recording since <date>` and renders **no SVG** — never a zero line. Scorecards read
 * the same field their dashboard tab reads, with `data-scorecard` / `data-value` so a test can compare
 * the two renders from the same fixture.
 */

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function Scorecard({ card }: { card: ScorecardSpec }) {
  return (
    <article
      className="admin-card admin-card-pad admin-scorecard"
      data-scorecard={card.id}
      data-value={card.value}
      data-as-of={card.asOf ?? "unknown"}
      data-window={card.window}
      data-n={card.n === null ? "unknown" : String(card.n)}
      data-scorecard-unavailable={card.unavailable ? "true" : undefined}
    >
      <div className="admin-label" data-card-title>{card.label}</div>
      <strong className="admin-scorecard-value" data-figure data-value={card.value}>
        {card.value}
      </strong>
      {card.spark && card.spark.points.some((point) => point.value !== null) ? (
        <div className="admin-scorecard-spark" aria-hidden="true">
          <Sparkline points={card.spark.points} />
        </div>
      ) : null}
      {card.note && <p className="admin-meta admin-scorecard-note">{oneLine(card.note)}</p>}
      {card.detail && <p className="admin-meta admin-scorecard-detail">{oneLine(card.detail)}</p>}
      {card.unavailable && (
        <p className="admin-meta" data-unavailable={card.id}>
          {oneLine(card.unavailable)}
        </p>
      )}
      <p className="admin-meta admin-scorecard-meta">
        window {card.window} · n {card.n === null ? "not reported" : formatInteger(card.n)} · as of {formatNzt(card.asOf)}
      </p>
    </article>
  );
}

function barData(chart: ChartSpec) {
  return chart.bars.map((bar) => ({
    key: bar.label,
    count: bar.value,
    display: formatChartValue(bar.value, chart.format),
  }));
}

export function ChartPanel({ chart }: { chart: ChartSpec }) {
  return (
    <section
      className="admin-card admin-card-pad admin-panel admin-chart-panel admin-panel-wide"
      data-panel={chart.id}
      data-chart={chart.id}
      data-chart-kind={chart.kind}
      data-chart-value={chart.valueRaw === null ? "unknown" : String(chart.valueRaw)}
      data-chart-latest={chart.valueRaw === null ? "unknown" : String(chart.valueRaw)}
      data-chart-last-point={chart.latestRaw === null ? "unknown" : String(chart.latestRaw)}
      data-chart-has-series={chart.hasSeries ? "true" : "false"}
      data-window={chart.window}
      data-as-of={chart.asOf ?? "unknown"}
      data-n={chart.n === null ? "unknown" : String(chart.n)}
    >
      <div className="admin-chart-head">
        <div>
          <h2 className="admin-section" style={{ margin: 0 }}>
            {chart.title}
          </h2>
          <p className="admin-meaning" data-panel-meaning="true">
            {chart.meaning}
          </p>
        </div>
        <div className="admin-chart-value" data-chart-value-text>
          <strong>{chart.hasSeries ? chart.valueText : "no series"}</strong>
          {chart.hasSeries && (
            <span className="admin-meta">
              latest point {chart.latestText} · peak {chart.peakText} · min {chart.minText}
            </span>
          )}
        </div>
      </div>

      {chart.hasSeries ? (
        <div className="admin-chart-body">
          {chart.kind === "line" && (
            <LineChart
              series={chart.series}
              format={chart.format}
              ariaLabel={`${chart.title} time series`}
            />
          )}
          {chart.kind === "stacked-bars" && (
            <StackedBarChart
              series={chart.series}
              format={chart.format}
              ariaLabel={`${chart.title} stacked bars`}
            />
          )}
          {chart.kind === "bars" && (
            <BarChart
              title=""
              bare
              data={barData(chart)}
              emptyText="no rows"
              formatValue={(value) => formatChartValue(value, chart.format)}
            />
          )}
        </div>
      ) : (
        <p className="admin-chart-empty" data-chart-empty>
          {chart.emptyText ?? "no series yet"}
        </p>
      )}

      <p className="admin-meta" data-panel-meta="true">
        {chart.source} · window {chart.window} · n {chart.n === null ? "not reported" : `${formatInteger(chart.n)}${chart.nLabel ? ` ${chart.nLabel}` : ""}`} · as of{" "}
        {formatNzt(chart.asOf)}
      </p>
      {chart.note && (
        <p className="admin-meta" data-panel-note="true">
          {chart.note}
        </p>
      )}
    </section>
  );
}

export function ChartsTab({ charts }: { charts: TabCharts }) {
  return (
    <>
      <section className="admin-scorecard-grid" aria-label={`${charts.label} scorecards`} data-scorecards={charts.tab}>
        {charts.scorecards.map((card) => (
          <Scorecard key={card.id} card={card} />
        ))}
      </section>
      <PanelGrid>
        {charts.charts.map((chart) => (
          <ChartPanel key={chart.id} chart={chart} />
        ))}
      </PanelGrid>
    </>
  );
}

export function ChartsSignedOut({ label }: { label: string }) {
  return (
    <section className="admin-card admin-card-pad" data-charts-signed-out="true">
      <div className="admin-label" data-card-title>{label}</div>
      <strong style={{ fontSize: "var(--admin-fs-body)" }}>Sign in to load the scorecards and charts.</strong>
      <p className="admin-meta" style={{ margin: "var(--admin-gap-2) 0 0" }}>
        Nothing on this page is read until the operator session exists. No figure, no source line and no
        chart is drawn behind the sign-in.
      </p>
    </section>
  );
}


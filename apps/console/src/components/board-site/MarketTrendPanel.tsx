import type { CSSProperties } from "react";
import MARKET_TREND_JSON from "@/lib/market-trend.generated.json";
import { thirtyDaySupportSentence } from "@/lib/market-thirty-day";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";

/**
 * #1273 / rule 48 — the market trend beside the dated level.
 *
 * Every number comes from `market-trend.generated.json`, mirrored from the ops artifact
 * `docs/state/market-trend.json` by `bin/market-trend.mjs`, which derives it from
 * `docs/state/market-series.jsonl`. This component types no figure and computes no delta:
 * it renders the level, the change and the two dates the artifact carries, and it says
 * "x402 is early" so a snapshot is never read as a verdict on its own.
 *
 * The series has no capture on 2026-12-07, so the artifact's `note` states that the change
 * spans the stored series rather than claiming a 7-day delta that was not measured.
 */

interface TrendMetric {
  key: string;
  label: string;
  sub: string;
  sourceField: string;
  from: number;
  to: number;
  delta: number;
  changePct: number | null;
  displayPct: string;
  displayMagnitude: string;
  direction: "up" | "down" | "flat";
  directionSymbol: string;
  comparable: boolean;
}

interface MarketTrendArtifact {
  schema: string;
  asOf: string;
  from: string;
  spanDays: number;
  exactWindow: boolean;
  wantedFrom: string;
  captures: number;
  windowDays: number;
  source: string;
  spanLabel: string;
  note: string;
  earlyStage: string;
  stageNote: string;
  sentence: string;
  metrics: Record<string, TrendMetric>;
}

const TREND = MARKET_TREND_JSON as unknown as MarketTrendArtifact;

const METRIC_ORDER = ["providers", "payers", "transfers"] as const;

const LABEL_STYLE: CSSProperties = {
  fontSize: 11.5,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--lp-dim, #9aa0b0)",
};

function directionColor(direction: TrendMetric["direction"]): string {
  if (direction === "up") return "var(--lp-mint, #6ee7b7)";
  if (direction === "down") return "var(--lp-amber, #f5b544)";
  return "var(--lp-dim, #9aa0b0)";
}

function MetricCard({ metric }: { metric: TrendMetric }) {
  return (
    <article
      data-market-trend-metric={metric.key}
      style={{
        border: "1px solid var(--lp-line, #1e222c)",
        borderRadius: 10,
        background: "var(--lp-panel, #0e1015)",
        padding: "12px 14px",
        minWidth: 0,
      }}
    >
      <div style={LABEL_STYLE}>{metric.label}</div>
      <div
        style={{
          fontSize: 24,
          fontWeight: 700,
          lineHeight: 1.2,
          marginTop: 4,
          fontVariantNumeric: "tabular-nums",
          overflowWrap: "break-word",
        }}
      >
        {metric.to.toLocaleString("en-US")}
      </div>
      <div
        data-market-trend-delta={metric.key}
        data-direction={metric.direction}
        style={{
          fontSize: 14,
          fontWeight: 650,
          lineHeight: 1.35,
          marginTop: 4,
          color: directionColor(metric.direction),
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {metric.directionSymbol} {metric.displayMagnitude} over {TREND.spanDays} day{TREND.spanDays === 1 ? "" : "s"}
      </div>
      <div style={{ fontSize: 12, color: "var(--lp-dim, #9aa0b0)", lineHeight: 1.45, marginTop: 4 }}>
        from {metric.from.toLocaleString("en-US")} on <span style={{ whiteSpace: "nowrap" }}>{TREND.from}</span>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--lp-dim, #9aa0b0)", lineHeight: 1.45, marginTop: 2 }}>
        {metric.sub}
      </div>
    </article>
  );
}

export function MarketTrendPanel() {
  const metrics = METRIC_ORDER.map((key) => TREND.metrics[key]).filter(Boolean);
  return (
    <section
      className="board-section"
      aria-labelledby="market-trend-heading"
      data-market-trend
      data-market-trend-asof={TREND.asOf}
      data-market-trend-from={TREND.from}
    >
      <div className="board-section-head">
        <h2 id="market-trend-heading">The market trend beside the level</h2>
        <span className="board-section-sub">
          latest capture {TREND.asOf} · compared with {TREND.from}
        </span>
      </div>
      <p className="board-summary" data-market-trend-early>
        <strong>{TREND.earlyStage}.</strong> {TREND.stageNote} <strong>{TREND.spanLabel}.</strong>{" "}
        <span style={{ whiteSpace: "nowrap" }}>Latest capture {TREND.asOf}.</span>
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
          marginTop: 14,
        }}
      >
        {metrics.map((metric) => (
          <MetricCard key={metric.key} metric={metric} />
        ))}
      </div>
      {/* #1861 / R820 — the 7-day figure with its date is what the data supports; no 30-day sum is published. */}
      <p className="board-note" data-market-window-support style={{ marginTop: 10, color: "var(--lp-dim, #9aa0b0)", fontSize: 13 }}>
        {thirtyDaySupportSentence(TREND.asOf)}
      </p>
      <p className="board-note" data-transfers-definition style={{ marginTop: 10, color: "var(--lp-dim, #9aa0b0)", fontSize: 13 }}>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>
      <p className="board-note" data-market-trend-span style={{ marginTop: 10, color: "var(--lp-dim, #9aa0b0)", fontSize: 13 }}>
        {TREND.note}
      </p>
      <p className="board-note" data-market-trend-source style={{ color: "var(--lp-dim, #9aa0b0)", fontSize: 13 }}>
        Source: <code>{TREND.source}</code> · window metric {TREND.windowDays} days · captured {TREND.asOf} · span{" "}
        {TREND.spanDays} days · {TREND.captures} captures.
      </p>
    </section>
  );
}

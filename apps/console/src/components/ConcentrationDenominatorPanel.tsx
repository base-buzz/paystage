import type { CSSProperties } from "react";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import {
  MARKET_CONCENTRATION,
  ORGANIC_SELLER_TREND,
  ORGANIC_VOLUME_TREND,
  X402STATS_CONCENTRATION,
  concentrationDenominatorSentence,
  formatCount,
  formatShare,
  formatUsd,
  x402statsProvenanceLine,
  type OrganicSellerPoint,
} from "@/lib/market-concentration";

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.6,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

const CARD_STYLE: CSSProperties = {
  minWidth: 0,
  padding: "10px 12px",
  border: "1px solid rgba(128,128,128,0.3)",
  borderRadius: 6,
};

const SMALL_STYLE: CSSProperties = {
  margin: "6px 0 0",
  fontSize: 11.5,
  lineHeight: 1.55,
  opacity: 0.75,
};

/** The organic-seller count line, drawn only through the weekly points that were measured. */
function OrganicSellersSparkline({ points }: { points: OrganicSellerPoint[] }) {
  if (points.length < 2) {
    return <div style={{ fontSize: 12.5, opacity: 0.6 }}>No organic-seller history is committed yet.</div>;
  }
  const width = 320;
  const height = 116;
  const pad = { left: 34, right: 12, top: 10, bottom: 22 };
  const times = points.map((point) => Date.parse(`${point.date}T00:00:00Z`));
  const values = points.map((point) => point.organicSellers);
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const timeSpan = Math.max(1, maxTime - minTime);
  const valueSpan = Math.max(1, maxValue - minValue);
  const x = (time: number) => pad.left + ((time - minTime) / timeSpan) * (width - pad.left - pad.right);
  const y = (value: number) => height - pad.bottom - ((value - minValue) / valueSpan) * (height - pad.top - pad.bottom);
  const coords = points.map((point, index) => ({ point, cx: x(times[index]), cy: y(point.organicSellers) }));
  const polyline = coords.map(({ cx, cy }) => `${cx.toFixed(1)},${cy.toFixed(1)}`).join(" ");
  const stroke = "#b45309";

  return (
    <figure style={{ margin: "8px 0 0" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label={`Organic sellers fell from ${points[0].organicSellers} on ${points[0].date} to ${points[points.length - 1].organicSellers} on ${points[points.length - 1].date}`}
        data-organic-sellers-sparkline="true"
        data-organic-sellers-points={points.length}
        style={{ display: "block", width: "100%", height: "auto", maxWidth: 480, margin: "0 auto" }}
      >
        <line x1={pad.left} y1={height - pad.bottom} x2={width - pad.right} y2={height - pad.bottom} stroke="currentColor" strokeOpacity="0.2" strokeWidth="1" />
        <line x1={pad.left} y1={pad.top} x2={width - pad.right} y2={pad.top} stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" strokeDasharray="3 4" />
        <text x={pad.left - 5} y={pad.top + 4} textAnchor="end" fontSize="10.5" fill="currentColor" opacity="0.55">
          {maxValue}
        </text>
        <text x={pad.left - 5} y={height - pad.bottom + 4} textAnchor="end" fontSize="10.5" fill="currentColor" opacity="0.55">
          {minValue}
        </text>
        <text x={pad.left} y={height - 5} textAnchor="start" fontSize="10.5" fill="currentColor" opacity="0.55">
          {points[0].date}
        </text>
        <text x={width - pad.right} y={height - 5} textAnchor="end" fontSize="10.5" fill="currentColor" opacity="0.55">
          {points[points.length - 1].date}
        </text>
        <polyline points={polyline} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {coords.map(({ point, cx, cy }, index) => (
          <circle key={point.date} cx={cx} cy={cy} r={index === coords.length - 1 ? 3.5 : 2.1} fill={stroke} />
        ))}
      </svg>
      <figcaption style={{ fontSize: 11, opacity: 0.6, marginTop: 2 }}>
        Weekly 30-day organic-seller count, {points[0].date} → {points[points.length - 1].date} · {points.length} snapshots · lower is narrower, not better
      </figcaption>
    </figure>
  );
}

/**
 * **Show the denominator (#1511).**
 *
 * Two "top-10 share" percentages sit side by side only when each says its own window, population and
 * denominator in the same block. Our 64.4% is a 7-day provider-transfer share across 5,801 providers;
 * x402stats' 89.4% is a 30-day reported-volume share across 12,594 seller wallets. The organic-seller
 * line is drawn from the committed weekly series so a falling count is visible beside the rising volume.
 */
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(month: string): string {
  return MONTH_SHORT[Number(month.slice(5, 7)) - 1] ?? month;
}

export function ConcentrationDenominatorPanel() {
  const own = MARKET_CONCENTRATION;
  const x = X402STATS_CONCENTRATION;
  const sellerTrend = ORGANIC_SELLER_TREND;
  const volumeTrend = ORGANIC_VOLUME_TREND;
  const organicSharePct = Math.round(x.organic.shareOfReported * 100);
  const monthlyReports = x.monthlyReports.map((report) => `${report.organicSellers} (${monthLabel(report.month)})`).join(" → ");

  return (
    <section
      data-concentration-denominators="true"
      style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid rgba(128,128,128,0.25)" }}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <h3 style={{ fontSize: 13, margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.65 }}>
          Concentration denominators
        </h3>
        <span style={{ fontSize: 11.5, opacity: 0.55 }}>
          two different measures, not one trend
        </span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, marginTop: 12 }}>
        <div data-concentration-side="ours" style={CARD_STYLE}>
          <div style={LABEL_STYLE}>Our top-10 share · {own.window.replace(" days", "-day")} · {formatCount(own.providers)} providers</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }} data-own-top10={formatShare(own.top10Share)}>
            {formatShare(own.top10Share)}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.6 }} data-own-denominator="true">
            The top 10 of <strong>{formatCount(own.providers)} providers</strong> account for{" "}
            <strong>{formatShare(own.top10Share)}</strong> of the observatory&apos;s{" "}
            {own.window.replace(" days", "-day")} reported transfers ({TRANSFERS_INDEX_LABEL}) summed across all{" "}
            {formatCount(own.providers)} providers in the capture of{" "}
            <strong>{own.at}</strong>.
          </p>
          <p style={SMALL_STYLE}>
            Denominator: total reported-transfer index over every provider in the {formatCount(own.providers)}-provider
            capture — the unit is provider host records, not wallets, and this is not settled income or an x402 call
            count. Source: <code style={{ fontSize: 11 }}>{own.sourceFile}</code> row {own.at} (
            <a href={own.source} rel="noreferrer">logicnodes observatory</a>).
          </p>
          <p style={SMALL_STYLE} data-transfers-definition>
            {TRANSFERS_DEFINITION_CORE}
          </p>
        </div>

        <div data-concentration-side="x402stats" style={CARD_STYLE}>
          <div style={LABEL_STYLE}>x402stats' top-10 share · {x.windowDays}-day reported volume · {formatCount(x.reported.sellers)} seller wallets</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }} data-x402stats-top10={formatShare(x.top10VolumeShare)}>
            {formatShare(x.top10VolumeShare)}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.6 }} data-x402stats-denominator="true">
            The top <strong>10 unnamed wallets</strong> hold <strong>{formatShare(x.top10VolumeShare)}</strong> of{" "}
            <strong>{x.windowDays}-day reported volume</strong> (<strong>{formatUsd(x.reported.volumeUsd)}</strong>) across{" "}
            <strong>{formatCount(x.reported.sellers)} sellers</strong> with any revenue in x402stats&apos;{" "}
            <strong>{x.readOn}</strong> snapshot.
          </p>
          <p style={SMALL_STYLE} data-x402stats-reported-organic="true">
            Reported → organic ({x.windowDays} days): <strong>{formatUsd(x.reported.volumeUsd)}</strong> →{" "}
            <strong>{formatUsd(x.organic.volumeUsd)}</strong> ({organicSharePct}% of reported). Median seller revenue:{" "}
            <strong>{`$${x.medianSellerRevenueUsd.toFixed(2)}`}</strong>. x402stats&apos; organic filter: {x.organic.definition}.
          </p>
          <p style={SMALL_STYLE} data-x402stats-wallets-note="true">
            The ten wallets are not named: {x.top10WalletsNote.replace(/^The ten wallets are not published: /, "")}
          </p>
        </div>
      </div>

      <p style={{ margin: "12px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.9 }} data-concentration-not-same-measure="true">
        <strong>Why these are not the same measure.</strong> {concentrationDenominatorSentence()}
      </p>

      <div
        data-organic-sellers-trend="true"
        style={{ marginTop: 14, paddingTop: 12, borderTop: "1px dashed rgba(128,128,128,0.35)" }}
      >
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
          <h4 style={{ fontSize: 12.5, margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.7 }}>
            x402stats organic sellers · {sellerTrend.direction === "falling" ? "falling" : sellerTrend.direction}
          </h4>
          <span style={{ fontSize: 11.5, opacity: 0.55 }}>seller count, not volume</span>
        </div>
        <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.6 }} data-organic-sellers-line="true">
          <strong>{sellerTrend.first?.organicSellers}</strong> ({sellerTrend.first?.date}) →{" "}
          <strong>{sellerTrend.latest?.organicSellers}</strong> ({sellerTrend.latest?.date}; snapshot computed{" "}
          {x.readOn}) · {sellerTrend.delta !== null && sellerTrend.delta < 0 ? `−${Math.abs(sellerTrend.delta)}` : sellerTrend.delta}{" "}
          sellers over the weekly record. Monthly reports read {monthlyReports}.
        </p>
        <OrganicSellersSparkline points={sellerTrend.points} />
        <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.82 }} data-organic-volume-line="true">
          Organic volume over the same weekly record: <strong>{formatUsd(volumeTrend.firstUsd)}</strong> (
          {sellerTrend.first?.date}) → <strong>{formatUsd(volumeTrend.latestUsd)}</strong> (
          {sellerTrend.latest?.date}) — <strong>{volumeTrend.multiple.toFixed(2)}×</strong>. Volume rose while the
          organic-seller count fell from {sellerTrend.first?.organicSellers} to {sellerTrend.latest?.organicSellers}; the
          growth is not breadth.
        </p>
      </div>

      <p style={{ margin: "10px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.72, overflowWrap: "anywhere" }} data-x402stats-provenance="true">
        <strong>x402stats provenance.</strong> {x402statsProvenanceLine()} Source:{" "}
        <a href={x.source} rel="noreferrer">{x.source}</a> · methodology{" "}
        <a href={x.methodologyUrl} rel="noreferrer">{x.methodologyVersion}</a> · x402stats&apos; own text: &ldquo;{x.apiQuote}&rdquo;.
        The site tile labels the same field &ldquo;{x.top10SiteLabel}&rdquo; ({x.top10SiteLabelNote}).
      </p>
    </section>
  );
}

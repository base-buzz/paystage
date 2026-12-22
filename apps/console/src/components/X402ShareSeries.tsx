import type { CSSProperties } from "react";
import SERIES_JSON from "@/lib/x402-share-series.generated.json";
import {
  containsGrowthLanguage,
  formatCount,
  latestShareMove,
  pointFraction,
  pointWindow,
  readX402ShareSeries,
  seriesReadiness,
  type ShareSeries,
} from "@/lib/x402-share-series";

/**
 * **The weekly x402 share series (#1367), captured at a fixed weekday and hour.**
 *
 * One hour is not a weekly point (R62's two adjacent hours disagreed beyond their intervals), so every
 * point here covers the same slot, `Wednesdays 02:00–03:00 UTC`, under the 826-payee map. Each point
 * prints its **numerator and denominator beside the share** — `7,497 of 184,232 (4.069%)` — and the
 * movement sentence is derived from the two latest points by `describeShareMove()`: a share that moved
 * higher while the x402 transfer count did not is reported as a denominator move, never as an increase.
 *
 * The page does not promise a line before the points exist: `seriesReadiness()` says how many weekly
 * points are collected and calls the series ready only at four.
 */
const COMMITTED_SERIES: ShareSeries = readX402ShareSeries(SERIES_JSON);

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.72,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  lineHeight: 1.5,
};

const FRACTION_STYLE: CSSProperties = {
  fontSize: 20,
  fontWeight: 620,
  lineHeight: 1.25,
  fontVariantNumeric: "tabular-nums",
};

const CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(128,128,128,0.25)",
  borderRadius: 6,
  padding: "10px 12px",
  minWidth: 0,
};

const SMALL_STYLE: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 12,
  lineHeight: 1.5,
  opacity: 0.86,
};

export function X402ShareSeries({ series = COMMITTED_SERIES }: { series?: ShareSeries }) {
  const readiness = seriesReadiness(series);
  const move = latestShareMove(series);
  if (move && !move.growthLanguageAllowed && containsGrowthLanguage(move.sentence)) {
    throw new Error("x402 share series: increase wording rendered while the x402 transfer count did not rise");
  }
  const displayed = [...series.points].reverse();
  const watchlistName = series.map.watchlist.split("/").pop() ?? series.map.watchlist;
  return (
    <div
      data-x402-share-series="true"
      style={{ marginTop: 14, padding: "12px", border: "1px solid rgba(128,128,128,0.3)", borderRadius: 6 }}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 620, lineHeight: 1.4 }}>The x402 share, weekly at a fixed hour</div>
          <span style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.82, overflowWrap: "break-word" }}>
            {series.slot.label} · {series.map.knownPayees}-payee map ({series.map.evmMatchable} EVM-matchable)
          </span>
        </div>
        <span style={{ fontSize: 11.5, lineHeight: 1.5, opacity: 0.78, overflowWrap: "anywhere" }}>
          {watchlistName}
        </span>
      </div>

      <p style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.88 }} data-x402-series-provenance>
        Fixed slot <strong>{series.slot.label}</strong> · Map <strong>{series.map.name}</strong> · Asset{" "}
        <strong>
          {series.asset.symbol} on {series.asset.network === "eip155:8453" ? "Base" : series.asset.network}
        </strong>{" "}
        · Read <strong>{series.generatedAt.slice(0, 19).replace("T", " ")} UTC</strong>
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.88 }} data-x402-series-floor>
        <strong>known-address coverage: a floor.</strong> {series.map.statement}
      </p>

      <p
        style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.88 }}
        data-x402-series-readiness={readiness.ready ? "ready" : "collecting"}
      >
        <strong>{readiness.text}</strong> A share is a quotient: the x402 transfer count and all Base USDC
        transfers are printed beside it, so a falling denominator is not read as an x402 increase.
      </p>

      {move ? (
        <p
          data-x402-share-series-move={move.countRose ? "count-up" : "count-not-up"}
          style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.6, opacity: 0.92 }}
        >
          <strong>Latest week, week over week:</strong> {move.sentence}
        </p>
      ) : (
        <p data-x402-share-series-move="no-comparison" style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.86 }}>
          One weekly point so far; a comparison needs a second point at the same hour.
        </p>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
          gap: 12,
          marginTop: 10,
        }}
      >
        {displayed.map((point) => {
          const countFraction = pointFraction(point, "count");
          const valueFraction = pointFraction(point, "value");
          return (
            <div key={point.week} data-x402-series-point={point.week} style={CARD_STYLE}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                <strong style={{ fontSize: 13, lineHeight: 1.4, whiteSpace: "nowrap" }}>{point.week}</strong>
                <span style={{ fontSize: 11.5, lineHeight: 1.4, opacity: 0.78, whiteSpace: "nowrap" }}>
                  {pointWindow(point)}
                </span>
              </div>
              <div style={{ ...LABEL_STYLE, marginTop: 6 }}>Share by count</div>
              <div style={FRACTION_STYLE} data-x402-series-fraction="count">
                {countFraction.text}
              </div>
              <p style={SMALL_STYLE}>
                <strong>{countFraction.numeratorLabel}</strong> out of{" "}
                <strong>{countFraction.denominatorLabel}</strong> (<strong>{countFraction.percent}</strong>, 95% CI{" "}
                {countFraction.interval})
              </p>
              <p style={SMALL_STYLE} data-x402-series-counts>
                x402 count <strong>{formatCount(point.x402Count)}</strong> · all Base USDC transfers{" "}
                <strong>{formatCount(point.allUsdcCount)}</strong>
              </p>
              <div style={{ ...LABEL_STYLE, marginTop: 8 }}>Share by value</div>
              <div style={{ fontSize: 13, fontWeight: 560, lineHeight: 1.4 }} data-x402-series-fraction="value">
                {valueFraction.text}
              </div>
              <p style={SMALL_STYLE}>
                {valueFraction.numeratorLabel} out of {valueFraction.denominatorLabel} ({valueFraction.percent}, 95% CI{" "}
                {valueFraction.interval})
              </p>
              <p style={{ ...SMALL_STYLE, marginTop: 6, fontSize: 11.5, opacity: 0.8 }}>
                blocks {formatCount(point.blockRange.from)}–{formatCount(point.blockRange.to)}
                {point.partial ? ` · partial: ${point.failedChunks}/${point.chunks} chunks failed` : ""}
              </p>
            </div>
          );
        })}
      </div>

      <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.8 }}>
        Method: {series.method}
      </p>
    </div>
  );
}

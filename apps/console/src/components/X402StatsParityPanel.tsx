import { Fragment } from "react";
import type { CSSProperties, ReactNode } from "react";
import { X402_STATS_PARITY } from "@/lib/x402stats-parity";

/**
 * The x402stats parity table (#1546 / R489) shown beside our market series on the 402board market page and
 * `/lab`. Every figure and caution sentence comes from `x402stats-parity.generated.json`; this component
 * types no number. The two windows differ (x402stats 30-day vs our 7-day), the definitions differ (on-chain
 * seller wallets vs listed directory hostnames), and the implied weekly is a scaling (30-day × 7/30), not a
 * measured week. The three overlapping rows carry our nearest capture: 2026-12-07 maps to 2026-12-06.
 */

const PARITY = X402_STATS_PARITY;

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.68,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

/**
 * #1093: every numeric cell on the board names its source in markup. x402stats' columns are a third-party
 * report (`observatory`, dated by its weekly point); our counted income and provider count come from the same
 * observatory capture, dated by `market-series.jsonl`'s capture day. A `title` hover is not a label.
 */
const STATS_SOURCE = { "data-source": "observatory" } as const;

const CELL: CSSProperties = { padding: "5px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", verticalAlign: "top" };
const HEAD_CELL: CSSProperties = { ...CELL, fontSize: 11, opacity: 0.75, verticalAlign: "bottom" };
const PROSE_MAX_WIDTH = "112ch";

/**
 * Keep dates intact at narrow widths. Vision review on 390px caught `2026-12-14` breaking at a hyphen into `2026-12-` /
 * `14` in a summary card and a paragraph; the text bytes are unchanged, only the wrap point is.
 */
const NO_BREAK = /(\d{4}-\d{2}-\d{2})/g;
const noBreak = (text: string): ReactNode[] =>
  text.split(NO_BREAK).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} style={{ whiteSpace: "nowrap" }}>{part}</span>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );

const usd = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;
const count = (value: number) => value.toLocaleString("en-US");
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;

export function X402StatsParityPanel() {
  const first = PARITY.overlaps[0];
  const last = PARITY.overlaps[PARITY.overlaps.length - 1];
  const byStatsDate = new Map(PARITY.overlaps.map((row) => [row.x402statsDate, row]));
  const firstWeek = PARITY.history[0];
  const lastWeek = PARITY.history[PARITY.history.length - 1];

  return (
    <section
      data-x402stats-parity="true"
      aria-labelledby="x402stats-parity-heading"
      style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid rgba(128,128,128,0.25)", minWidth: 0 }}
    >
      <div style={{ display: "flex", gap: "6px 14px", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <h3 id="x402stats-parity-heading" style={{ fontSize: 13, margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.68 }}>
          x402stats parity · {PARITY.history.length} weekly 30-day points vs our 7-day series
        </h3>
        <span style={{ fontSize: 11.5, opacity: 0.72 }}>
          read {PARITY.source.readOn} · {PARITY.source.methodologyVersion}
        </span>
      </div>

      <p data-parity-window-note="true" style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.88, maxWidth: PROSE_MAX_WIDTH }}>
        <strong>Windows differ.</strong> {noBreak(PARITY.copy.windowNote)}
      </p>
      <p data-parity-seller-note="true" style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.88, maxWidth: PROSE_MAX_WIDTH }}>
        <strong>Definitions differ.</strong> {noBreak(PARITY.copy.sellerDefinitionNote)}
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, marginTop: 12 }}>
        <article data-parity-level="true" style={{ border: "1px solid rgba(128,128,128,0.28)", borderRadius: 8, padding: "10px 12px", minWidth: 0 }}>
          <div style={LABEL_STYLE}>Our level vs its implied weekly</div>
          <div style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.2, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
            {signed(first.ourVsImpliedPct)} → {signed(last.ourVsImpliedPct)}
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.75, lineHeight: 1.5, marginTop: 3 }}>
            three overlaps: {noBreak(`${first.x402statsDate}, ${PARITY.overlaps[1]?.x402statsDate}, ${last.x402statsDate}`)}
          </div>
        </article>
        <article data-parity-sellers="true" style={{ border: "1px solid rgba(128,128,128,0.28)", borderRadius: 8, padding: "10px 12px", minWidth: 0 }}>
          <div style={LABEL_STYLE}>Sellers vs our providers</div>
          <div style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.2, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
            {signed(PARITY.threeWeek.x402statsSellersPct ?? 0)} vs {signed(PARITY.threeWeek.ourProvidersPct ?? 0)}
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.75, lineHeight: 1.5, marginTop: 3 }}>
            {count(first.x402statsSellers)} → {count(last.x402statsSellers)} seller wallets · {count(first.ourProviders)} → {count(last.ourProviders)} listed providers
          </div>
        </article>
        <article data-parity-organic="true" style={{ border: "1px solid rgba(128,128,128,0.28)", borderRadius: 8, padding: "10px 12px", minWidth: 0 }}>
          <div style={LABEL_STYLE}>Organic share</div>
          <div style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.2, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
            {PARITY.threeWeek.x402statsOrganicShareFrom}% → {PARITY.threeWeek.x402statsOrganicShareTo}%
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.75, lineHeight: 1.5, marginTop: 3 }}>while x402stats raw is flat; organic {signed(PARITY.threeWeek.x402statsOrganicPct ?? 0)}</div>
        </article>
      </div>

      <p data-parity-level-sentence="true" style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.9, maxWidth: PROSE_MAX_WIDTH }}>
        {noBreak(PARITY.copy.levelSentence)}
      </p>
      <p data-parity-direction-sentence="true" style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.9, maxWidth: PROSE_MAX_WIDTH }}>
        {noBreak(PARITY.copy.directionSentence)}
      </p>
      <p data-parity-full-window="true" style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.82, maxWidth: PROSE_MAX_WIDTH }}>
        {noBreak(PARITY.copy.fullWindowSentence)}
      </p>
      <p data-parity-last-week="true" style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.65, opacity: 0.82, maxWidth: PROSE_MAX_WIDTH }}>
        {noBreak(PARITY.copy.lastWeekSentence)}
      </p>

      <p data-parity-scroll-hint="true" style={{ margin: "12px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.75 }}>
        Ten columns: at narrow widths the table scrolls sideways rather than dropping a column, so every row keeps its
        window and its source.
      </p>
      <div style={{ marginTop: 6, overflowX: "auto", border: "1px solid rgba(128,128,128,0.25)", borderRadius: 8 }}>
        <table aria-label="x402stats weekly 30-day points against our 7-day series" style={{ width: "100%", minWidth: 860, borderCollapse: "collapse", fontSize: 12.5 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid rgba(128,128,128,0.3)" }}>
              <th scope="col" style={{ ...HEAD_CELL, textAlign: "left" }}>week</th>
              <th scope="col" style={HEAD_CELL}>x402stats raw 30d</th>
              <th scope="col" style={HEAD_CELL}>implied 7d (×7/30)</th>
              <th scope="col" style={HEAD_CELL}>our 7d counted</th>
              <th scope="col" style={HEAD_CELL}>ours vs implied</th>
              <th scope="col" style={HEAD_CELL}>x402stats sellers</th>
              <th scope="col" style={HEAD_CELL}>our providers</th>
              <th scope="col" style={HEAD_CELL}>x402stats organic 30d</th>
              <th scope="col" style={HEAD_CELL}>organic share</th>
              <th scope="col" style={HEAD_CELL}>organic sellers</th>
            </tr>
          </thead>
          <tbody>
            {PARITY.history.map((point) => {
              const overlap = byStatsDate.get(point.date);
              return (
                <tr key={point.date} data-parity-week={point.date} data-parity-overlap={overlap ? "true" : "false"} style={{ borderTop: "1px solid rgba(128,128,128,0.16)", background: overlap ? "rgba(110,231,183,0.07)" : undefined }}>
                  <th scope="row" style={{ padding: "5px 8px", textAlign: "left", fontWeight: overlap ? 650 : 500, whiteSpace: "nowrap", verticalAlign: "top" }}>
                    {point.date}
                    {overlap ? <span style={{ marginLeft: 6, fontSize: 10.5, opacity: 0.7 }}>overlap</span> : null}
                  </th>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{usd(point.volumeUsd)}</td>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{usd(point.impliedWeeklyUsd)}</td>
                  <td {...STATS_SOURCE} data-captured-at={overlap?.ourDate ?? point.date} style={CELL}>
                    {overlap ? (
                      <>
                        {usd(overlap.ourCountedUsd)}
                        <span style={{ display: "block", fontSize: 10.5, opacity: 0.72 }}>{overlap.ourDate}</span>
                      </>
                    ) : (
                      <span style={{ opacity: 0.45 }}>—</span>
                    )}
                  </td>
                  <td {...STATS_SOURCE} data-captured-at={overlap?.ourDate ?? point.date} style={{ ...CELL, fontWeight: overlap ? 650 : 400 }}>
                    {overlap ? signed(overlap.ourVsImpliedPct) : <span style={{ opacity: 0.45 }}>—</span>}
                  </td>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{count(point.sellers)}</td>
                  <td {...STATS_SOURCE} data-captured-at={overlap?.ourDate ?? point.date} style={CELL}>{overlap ? count(overlap.ourProviders) : <span style={{ opacity: 0.45 }}>—</span>}</td>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{usd(point.organicVolumeUsd)}</td>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{share(point.organicShare)}</td>
                  <td {...STATS_SOURCE} data-captured-at={point.date} style={CELL}>{count(point.organicSellers)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p data-parity-caption="true" style={{ margin: "8px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.78, maxWidth: PROSE_MAX_WIDTH }}>
        {noBreak(`All ${PARITY.history.length} x402stats weekly 30-day points (${firstWeek.date} → ${lastWeek.date}); the three rows overlapping our 7-day series carry our nearest capture. Windows differ: x402stats is 30-day and ours is 7-day; implied weekly is the 30-day volume × 7/30, a scaling, not a measured week.`)}
      </p>

      <p data-parity-provenance="true" style={{ margin: "8px 0 0", fontSize: 11.5, lineHeight: 1.65, opacity: 0.82, overflowWrap: "anywhere", maxWidth: PROSE_MAX_WIDTH }}>
        <strong>Provenance.</strong> {noBreak(PARITY.copy.provenanceLine)} Source:{" "}
        <a href={PARITY.source.url} rel="noreferrer">{PARITY.source.url}</a> · methodology{" "}
        <a href={PARITY.source.methodologyUrl} rel="noreferrer">{PARITY.source.methodologyVersion}</a>.
      </p>
    </section>
  );
}

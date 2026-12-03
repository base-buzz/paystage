import type { CSSProperties } from "react";
import SHARE_JSON from "@/lib/x402-share.generated.json";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_X402_COVERAGE } from "@/lib/network-coverage";
import {
  FLOOR_LABEL,
  formatCount,
  formatSharePercent,
  formatUsd,
  readX402Share,
  type X402ShareWindow,
} from "@/lib/x402-share";

/**
 * **The x402 share, beside the market number (#683).**
 *
 * The reported/organic figure answers "how much did x402 sellers report". This answers the other
 * half a reader needs: **how much of the USDC moving on Base is x402 at all**. It is deliberately
 * small and it is a **floor** — 805 known payees is a partial map, and a real x402 seller outside
 * it is counted as "other" — so the coverage line is part of the figure, not a footnote.
 *
 * Every number comes from the committed JSON (`bin/x402-share.mjs`); nothing is fetched or
 * recomputed at request time, and a second adjacent hour is printed with its reproduction verdict.
 */
const SHARE = readX402Share(SHARE_JSON);
const WINDOW_A = SHARE.windows.find((window) => window.id === "A") ?? SHARE.windows[0];
const WINDOW_B = SHARE.windows.find((window) => window.id === "B") ?? SHARE.windows[1];

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.55,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

function utcWindow(window: X402ShareWindow): string {
  const from = window.from.slice(0, 16).replace("T", " ");
  const to = window.to.slice(11, 16);
  return `${from.slice(0, 10)} ${from.slice(11)}–${to} UTC`;
}

function intervalText(interval: [number, number]): string {
  return `${formatSharePercent(interval[0])}–${formatSharePercent(interval[1])}`;
}

export function X402ShareFigure() {
  const { coverage, reproduction } = SHARE;
  const countInterval = intervalText(WINDOW_A.countInterval);
  const valueInterval = intervalText(WINDOW_A.valueInterval);
  const reproducedBoth = reproduction.count.reproduced && reproduction.value.reproduced;
  const countRatio = WINDOW_B.shareByCount > 0 ? WINDOW_A.shareByCount / WINDOW_B.shareByCount : null;

  return (
    <div
      data-x402-share="true"
      style={{ marginTop: 14, padding: "10px 12px", border: "1px solid rgba(128,128,128,0.3)", borderRadius: 6 }}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 620 }}>The x402 share of Base USDC activity</div>
          <CoverageLabel id="x402share" coverage={COMMITTED_X402_COVERAGE} />
        </div>
        <span style={{ fontSize: 11.5, opacity: 0.6 }}>
          {utcWindow(WINDOW_A)} · blocks {formatCount(WINDOW_A.fromBlock)}–{formatCount(WINDOW_A.toBlock)}
        </span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16, marginTop: 10 }}>
        <div>
          <div style={LABEL_STYLE}>By count</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatSharePercent(WINDOW_A.shareByCount)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            {formatCount(WINDOW_A.known.count)} of {formatCount(WINDOW_A.transfers)} USDC transfers went to a known
            x402 payTo. {Math.round(SHARE.reproduction.intervalConfidence * 100)}% interval {countInterval}.
          </p>
        </div>
        <div>
          <div style={LABEL_STYLE}>By value</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatSharePercent(WINDOW_A.shareByValue)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            {formatUsd(WINDOW_A.known.usd)} of {formatUsd(WINDOW_A.total.usd)} in USDC moved to a known x402 payTo.{" "}
            {Math.round(SHARE.reproduction.intervalConfidence * 100)}% interval {valueInterval}.
          </p>
        </div>
        <div>
          <div style={LABEL_STYLE}>Population seen</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatCount(WINDOW_A.distinctRecipients)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            distinct recipient addresses in the window, of which {formatCount(WINDOW_A.known.distinctRecipients)} are known
            x402 payTo addresses. Value is USDC at {SHARE.asset.usdPeg}.
          </p>
        </div>
      </div>

      <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }}>
        <strong>{FLOOR_LABEL}.</strong> {coverage.statement}
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-x402-share-reproduction>
        <strong>Second window, adjacent hour:</strong> {utcWindow(WINDOW_B)} measured{" "}
        <strong>{formatSharePercent(WINDOW_B.shareByCount)}</strong> by count and{" "}
        <strong>{formatSharePercent(WINDOW_B.shareByValue)}</strong> by value.{" "}
        {reproducedBoth
          ? `Both point estimates fall inside the first window's ${Math.round(SHARE.reproduction.intervalConfidence * 100)}% intervals, so the share reproduces.`
          : `The value share${reproduction.value.reproduced ? " falls" : " does not fall"} inside the first window's ${Math.round(SHARE.reproduction.intervalConfidence * 100)}% interval; the count share${reproduction.count.reproduced ? " falls" : " does not"} (${formatSharePercent(WINDOW_B.shareByCount)} against ${formatSharePercent(WINDOW_A.shareByCount)}${countRatio ? `, about ${countRatio.toFixed(1)}x lower in the second hour` : ""}). Both windows are published rather than choosing the steadier-looking one.`}
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.7 }}>
        Method: {SHARE.method}
      </p>
    </div>
  );
}

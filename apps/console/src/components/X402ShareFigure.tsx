import type { CSSProperties } from "react";
import SHARE_JSON from "@/lib/x402-share.generated.json";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_X402_COVERAGE } from "@/lib/network-coverage";
import {
  formatCount,
  formatSharePercent,
  formatUsd,
  formatUtcWindow,
  readX402Share,
  shareProvenance,
  type X402ShareMeasurement,
  type X402ShareWindow,
} from "@/lib/x402-share";

/**
 * **The x402 share, beside the market number (#683), with its provenance (#974).**
 *
 * The reported/organic figure answers "how much did x402 sellers report". This answers the other
 * half a reader needs: **how much of the USDC moving on Base is x402 at all**. It is deliberately
 * small and it is a **floor** — 805 known payees is a partial map, and a real x402 seller outside
 * it is counted as "other" — so the coverage line is part of the figure, not a footnote.
 *
 * The number never renders alone: `shareProvenance` reads the window, the source clause and the
 * read date out of the committed artefact, and throws when one is missing rather than printing a
 * bare percentage. Every number comes from the committed JSON (`bin/x402-share.mjs`); nothing is
 * fetched or recomputed at request time, and a second adjacent hour is printed with its verdict.
 */
const COMMITTED_SHARE: X402ShareMeasurement = readX402Share(SHARE_JSON);

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.55,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

function windowById(share: X402ShareMeasurement, id: string, fallback: number): X402ShareWindow {
  const window = share.windows.find((candidate) => candidate.id === id) ?? share.windows[fallback];
  if (!window) throw new Error(`x402 share: window ${id} is missing from the committed measurement`);
  return window;
}

function intervalText(interval: [number, number]): string {
  return `${formatSharePercent(interval[0])}–${formatSharePercent(interval[1])}`;
}

/**
 * `share` is a prop so the published block can be rendered from a fixture in the test — the test
 * drops the floor flag or the read date from a copy of the artefact and expects the render to fail.
 */
export function X402ShareFigure({ share = COMMITTED_SHARE }: { share?: X402ShareMeasurement }) {
  const windowA = windowById(share, "A", 0);
  const windowB = windowById(share, "B", 1);
  const provenance = shareProvenance(share, windowA);
  const { coverage, reproduction } = share;
  const countInterval = intervalText(windowA.countInterval);
  const valueInterval = intervalText(windowA.valueInterval);
  const reproducedBoth = reproduction.count.reproduced && reproduction.value.reproduced;
  const countRatio = windowB.shareByCount > 0 ? windowA.shareByCount / windowB.shareByCount : null;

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
          blocks {formatCount(windowA.fromBlock)}–{formatCount(windowA.toBlock)}
        </span>
      </div>

      {/* (#974) The provenance line is derived from the artefact, never typed into the page. */}
      <p
        data-x402-share-provenance="true"
        style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }}
      >
        Window <strong>{provenance.window}</strong> · Method <strong>{provenance.method}</strong> · Read{" "}
        <strong>{provenance.readDate}</strong>
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16, marginTop: 10 }}>
        <div>
          <div style={LABEL_STYLE}>By count</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatSharePercent(windowA.shareByCount)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            {formatCount(windowA.known.count)} of {formatCount(windowA.transfers)} USDC transfers went to a known
            x402 payTo. {Math.round(reproduction.intervalConfidence * 100)}% interval {countInterval}.
          </p>
        </div>
        <div>
          <div style={LABEL_STYLE}>By value</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatSharePercent(windowA.shareByValue)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            {formatUsd(windowA.known.usd)} of {formatUsd(windowA.total.usd)} in USDC moved to a known x402 payTo.{" "}
            {Math.round(reproduction.intervalConfidence * 100)}% interval {valueInterval}.
          </p>
        </div>
        <div>
          <div style={LABEL_STYLE}>Population seen</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }}>{formatCount(windowA.distinctRecipients)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            distinct recipient addresses in the window, of which {formatCount(windowA.known.distinctRecipients)} are known
            x402 payTo addresses. Value is USDC at {share.asset.usdPeg}.
          </p>
        </div>
      </div>

      <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-x402-share-floor>
        <strong>{provenance.floor}.</strong> {coverage.statement}
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-x402-share-reproduction>
        <strong>Second window, adjacent hour:</strong> {formatUtcWindow(windowB.from, windowB.to)} measured{" "}
        <strong>{formatSharePercent(windowB.shareByCount)}</strong> by count and{" "}
        <strong>{formatSharePercent(windowB.shareByValue)}</strong> by value over the same length.{" "}
        {reproducedBoth
          ? `Both point estimates fall inside the first window's ${Math.round(reproduction.intervalConfidence * 100)}% intervals, so the share reproduces.`
          : `The value share${reproduction.value.reproduced ? " falls" : " does not fall"} inside the first window's ${Math.round(reproduction.intervalConfidence * 100)}% interval; the count share${reproduction.count.reproduced ? " falls" : " does not"} (${formatSharePercent(windowB.shareByCount)} against ${formatSharePercent(windowA.shareByCount)}${countRatio ? `, about ${countRatio.toFixed(1)}x lower in the second hour` : ""}). Both windows are published rather than choosing the steadier-looking one.`}
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.7 }}>
        Method detail: {share.method}
      </p>
    </div>
  );
}

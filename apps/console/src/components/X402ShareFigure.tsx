import type { CSSProperties } from "react";
import SHARE_JSON from "@/lib/x402-share.generated.json";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_X402_COVERAGE } from "@/lib/network-coverage";
import {
  formatCount,
  formatUtcWindow,
  readX402Share,
  shareFraction,
  shareProvenance,
  type ShareFraction,
  type X402ShareMeasurement,
  type X402ShareWindow,
} from "@/lib/x402-share";

/**
 * **The x402 share, beside the market number (#683), with its provenance (#974) and as a fraction (#975).**
 *
 * The reported/organic figure answers "how much did x402 sellers report". This answers the other
 * half a reader needs: **how much of the USDC moving on Base is x402 at all**. It is deliberately
 * small and it is a **floor** — 805 known payees is a partial map, and a real x402 seller outside
 * it is counted as "other" — so the coverage line is part of the figure, not a footnote.
 *
 * The number never renders alone: `shareProvenance` reads the window, the source clause and the
 * read date out of the committed artefact, and throws when one is missing. **The figure itself is a
 * labelled fraction, not a percentage** — `515 of 294,168` with both sides named — because at
 * 0.175% a bare `%` reads as zero and hides both what was counted and what it was counted against.
 * The percentage survives only inside the parenthetical that follows the fraction, with its
 * interval. Every number comes from the committed JSON (`bin/x402-share.mjs`); nothing is fetched
 * or recomputed at request time.
 */
const COMMITTED_SHARE: X402ShareMeasurement = readX402Share(SHARE_JSON);

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.55,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

const FRACTION_STYLE: CSSProperties = {
  fontSize: 24,
  fontWeight: 620,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
};

function windowById(share: X402ShareMeasurement, id: string, fallback: number): X402ShareWindow {
  const window = share.windows.find((candidate) => candidate.id === id) ?? share.windows[fallback];
  if (!window) throw new Error(`x402 share: window ${id} is missing from the committed measurement`);
  return window;
}

/**
 * **One published fraction: the number first, its two names, then the percentage in a parenthetical.**
 *
 * The denominator is the whole window — every USDC transfer seen, not a list length — and the
 * numerator is the side that went to a known x402 `payTo`. `data-x402-share-fraction` is the hook the
 * guard reads: it fails when a `%` renders in a block without an adjacent `N of M`, when either label
 * is missing, or when the rendered numerator/denominator disagree with the artefact.
 */
function FractionFigure({
  fraction,
  window: windowText,
  confidence,
  figureId,
}: {
  fraction: ShareFraction;
  window: string;
  confidence: number;
  figureId: string;
}) {
  return (
    <div data-x402-share-fraction={fraction.kind} data-figure={figureId}>
      <div style={LABEL_STYLE}>{fraction.kind === "count" ? "By count" : "By value"}</div>
      <div style={FRACTION_STYLE}>{fraction.text}</div>
      <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
        <strong>{fraction.numeratorLabel}</strong> out of <strong>{fraction.denominatorLabel}</strong>,{" "}
        {windowText} (<strong>{fraction.percent}</strong>, {confidence}% CI {fraction.interval})
      </p>
    </div>
  );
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
  const confidence = Math.round(reproduction.intervalConfidence * 100);
  const countFraction = shareFraction(windowA, "count");
  const valueFraction = shareFraction(windowA, "value");
  const countFractionB = shareFraction(windowB, "count");
  const valueFractionB = shareFraction(windowB, "value");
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

      {/* (#974) The floor label sits above the number, so the fraction is read as a lower bound. */}
      <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-x402-share-floor>
        <strong>{provenance.floor}.</strong> {coverage.statement}
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16, marginTop: 10 }}>
        <FractionFigure fraction={countFraction} window={provenance.window} confidence={confidence} figureId="x402share.count" />
        <FractionFigure fraction={valueFraction} window={provenance.window} confidence={confidence} figureId="x402share.value" />
        <div>
          <div style={LABEL_STYLE}>Population seen</div>
          <div style={FRACTION_STYLE}>{formatCount(windowA.distinctRecipients)}</div>
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.75 }}>
            distinct recipient addresses in the window, of which {formatCount(windowA.known.distinctRecipients)} are known
            x402 payTo addresses. Value is USDC at {share.asset.usdPeg}.
          </p>
        </div>
      </div>

      <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-x402-share-reproduction>
        <strong>Second window, adjacent hour:</strong> {formatUtcWindow(windowB.from, windowB.to)} measured{" "}
        <strong>{countFractionB.text}</strong> ({countFractionB.percent}) by count and{" "}
        <strong>{valueFractionB.text}</strong> ({valueFractionB.percent}) by value over the same length.{" "}
        {reproducedBoth
          ? `Both point estimates fall inside the first window's ${confidence}% intervals, so the share reproduces.`
          : `The value share${reproduction.value.reproduced ? " falls" : " does not fall"} inside the first window's ${confidence}% interval; the count share${reproduction.count.reproduced ? " falls" : " does not"} (${countFractionB.text} against ${countFraction.text}${countRatio ? `, about ${countRatio.toFixed(1)}x lower in the second hour` : ""}). Both windows are published rather than choosing the steadier-looking one.`}
      </p>

      <p style={{ margin: "6px 0 0", fontSize: 11.5, lineHeight: 1.6, opacity: 0.7 }}>
        Method detail: {share.method}
      </p>
    </div>
  );
}

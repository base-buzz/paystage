import type { CSSProperties } from "react";
import SHARE_JSON from "@/lib/x402-share.generated.json";
import CALLDATA_JSON from "@/lib/x402-share-calldata.generated.json";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_X402_COVERAGE } from "@/lib/network-coverage";
import { readCalldataEvidence, type CalldataEvidence } from "@/lib/x402-share-calldata";
import {
  accountsForClause,
  concentrationClause,
  excludingStatement,
  formatCount,
  formatUtcWindow,
  readX402Share,
  shareFraction,
  shareProvenance,
  shareStatement,
  topSellerLabel,
  type ShareFraction,
  type X402ShareMeasurement,
  type X402ShareWindow,
} from "@/lib/x402-share";

/**
 * **The x402 share, beside the market number (#683), with its provenance (#974) and as a fraction (#975).**
 *
 * The reported/organic figure answers "how much did x402 sellers report". This answers the other
 * half a reader needs: **how much of the USDC moving on Base is x402 at all**. It is deliberately
 * small and it is a **floor** — the watched and directory payees are a partial map, and a real x402
 * seller outside them is counted as "other" — so the coverage line is part of the figure, not a
 * footnote.
 *
 * The number never renders alone: `shareProvenance` reads the window, the source clause and the
 * read date out of the committed artefact, and throws when one is missing. **The figure itself is a
 * labelled fraction, not a percentage** — the observed `known of total` transfers with both sides
 * named — because a tiny bare `%` reads as zero and hides both what was counted and what it was
 * counted against. The percentage survives only inside the parenthetical that follows the fraction,
 * with its interval. **The concentration is in the same sentence as every share (#1261)**: a share
 * with one top seller is a smaller claim than it looks, so `count X% · top-seller Y% · value Z%` and
 * the top-seller clause are derived from the same committed JSON (`bin/x402-share.mjs`) and nothing
 * is retyped or recomputed at request time.
 */
const COMMITTED_SHARE: X402ShareMeasurement = readX402Share(SHARE_JSON);
/** (#2002) The calldata evidence: read through the typed reader, so a share with no witness cannot render. */
const COMMITTED_CALLDATA = readCalldataEvidence(CALLDATA_JSON);

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "#eceef4",
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

const FRACTION_STYLE: CSSProperties = {
  fontSize: "clamp(15px, 3.2vw, 24px)",
  fontWeight: 620,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

function windowById(share: X402ShareMeasurement, id: string, fallback: number): X402ShareWindow {
  const window = share.windows.find((candidate) => candidate.id === id) ?? share.windows[fallback];
  if (!window) throw new Error(`x402 share: window ${id} is missing from the committed measurement`);
  return window;
}

/**
 * The top seller's name kept whole on one line: a hostname broken at its hyphen reads as a different
 * string. It fits the narrowest panel column; falls back to the payTo address when no host is known.
 */
function TopSellerMention({ concentration }: { concentration: X402ShareWindow["concentration"] }) {
  return (
    <span style={{ display: "inline-block", whiteSpace: "nowrap" }}>{topSellerLabel(concentration)}</span>
  );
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
  concentration,
  figureId,
}: {
  fraction: ShareFraction;
  window: string;
  confidence: number;
  concentration: string;
  figureId: string;
}) {
  return (
    <div data-x402-share-fraction={fraction.kind} data-figure={figureId}>
      <div style={LABEL_STYLE}>{fraction.kind === "count" ? "By count" : "By value"}</div>
      <div style={FRACTION_STYLE}>{fraction.text}</div>
      <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff", overflowWrap: "break-word" }}>
        <strong>{fraction.percent}</strong> ({confidence}% CI {fraction.interval}) — {concentration};{" "}
        <strong>{fraction.numeratorLabel}</strong> out of <strong>{fraction.denominatorLabel}</strong>, over{" "}
        {windowText}
      </p>
    </div>
  );
}

/**
 * `share` is a prop so the published block can be rendered from a fixture in the test — the test
 * drops the floor flag or the read date from a copy of the artefact and expects the render to fail.
 */
export function X402ShareFigure({
  share = COMMITTED_SHARE,
  calldata = COMMITTED_CALLDATA,
}: {
  share?: X402ShareMeasurement;
  calldata?: CalldataEvidence;
}) {
  const windowA = windowById(share, "A", 0);
  const windowB = windowById(share, "B", 1);
  const provenance = shareProvenance(share, windowA);
  const shown = readCalldataEvidence(calldata);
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
      style={{
        marginTop: 14,
        padding: "14px 16px 20px",
        border: "1px solid rgba(128,128,128,0.3)",
        borderRadius: 6,
        overflowWrap: "break-word",
      }}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 620 }}>The x402 share of Base USDC activity</div>
          <CoverageLabel id="x402share" coverage={COMMITTED_X402_COVERAGE} style={{ color: "#dfe3ec", opacity: 1 }} />
        </div>
        <span style={{ fontSize: 11.5, color: "#dfe3ec" }}>
          blocks {formatCount(windowA.fromBlock)}–{formatCount(windowA.toBlock)}
        </span>
      </div>

      {/* (#974) The provenance line is derived from the artefact, never typed into the page. */}
      <p
        data-x402-share-provenance="true"
        style={{ margin: "12px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff" }}
      >
        Window <strong style={{ whiteSpace: "nowrap" }}>{provenance.window}</strong> · Method <strong>{provenance.method}</strong> · Read{" "}
        <strong style={{ whiteSpace: "nowrap" }}>{provenance.readDate}</strong>
      </p>

      {/* (#974) The floor label sits above the number, so the fraction is read as a lower bound. */}
      <p style={{ margin: "12px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff" }} data-x402-share-floor>
        <strong>{provenance.floor}.</strong> {coverage.statement}
      </p>

      {/* (#1261) The required one-line statement: count share, top-seller concentration, value share. */}
      <p
        data-x402-share-statement="true"
        style={{ margin: "16px 0 0", fontSize: 13, lineHeight: 1.8, fontWeight: 600, color: "#f2f3f6" }}
      >
        {countFraction.text} {countFraction.numeratorLabel} out of {countFraction.denominatorLabel} and{" "}
        {valueFraction.text} {valueFraction.numeratorLabel} out of {valueFraction.denominatorLabel}:{" "}
        {shareStatement(windowA)} — top seller <TopSellerMention concentration={windowA.concentration} />.
        <br />
        {excludingStatement(windowA)}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "18px 24px", marginTop: 18, alignItems: "start" }}>
        <FractionFigure
          fraction={countFraction}
          window={provenance.window}
          confidence={confidence}
          concentration={concentrationClause(windowA, "count")}
          figureId="x402share.count"
        />
        <FractionFigure
          fraction={valueFraction}
          window={provenance.window}
          confidence={confidence}
          concentration={concentrationClause(windowA, "value")}
          figureId="x402share.value"
        />
        <div>
          <div style={LABEL_STYLE}>Population seen</div>
          <div style={FRACTION_STYLE}>{formatCount(windowA.distinctRecipients)}</div>
          <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff" }}>
            distinct recipient addresses in the window, of which {formatCount(windowA.known.distinctRecipients)} are known
            x402 payTo addresses. Value is USDC at {share.asset.usdPeg}.
          </p>
        </div>
      </div>

      <p style={{ margin: "16px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff", paddingTop: 12, borderTop: "1px solid rgba(128,128,128,0.25)" }} data-x402-share-reproduction>
        <strong>Second window, adjacent hour:</strong> {formatUtcWindow(windowB.from, windowB.to)} measured{" "}
        <strong>{countFractionB.text}</strong> {countFractionB.numeratorLabel} out of {countFractionB.denominatorLabel} and{" "}
        <strong>{valueFractionB.text}</strong> {valueFractionB.numeratorLabel} out of {valueFractionB.denominatorLabel}:{" "}
        <strong>{shareStatement(windowB)}</strong> — top seller <TopSellerMention concentration={windowB.concentration} />.
        <br />
        {reproducedBoth
          ? `Both point estimates fall inside the first window's ${confidence}% intervals, so the share reproduces.`
          : `The value share${reproduction.value.reproduced ? " falls" : " does not fall"} inside the first window's ${confidence}% interval; the count share${reproduction.count.reproduced ? " falls" : " does not"} (${countFractionB.text} against ${countFraction.text}${countRatio ? `, about ${countRatio.toFixed(1)}x lower in the second hour` : ""}). Both windows are published rather than choosing the steadier-looking one.`}
      </p>

      {/* (#2002) The calldata behind the share: what the settlement transaction called, and what the
          selector cannot witness (the HTTP PAYMENT-SIGNATURE header is not on chain). The evidence is
          re-read at render, so a fixture that drops the witness's limit fails instead of printing. */}
      <p
        data-x402-share-calldata="true"
        style={{ margin: "16px 0 0", fontSize: 12, lineHeight: 1.85, color: "#ffffff", paddingTop: 12, borderTop: "1px solid rgba(128,128,128,0.25)" }}
      >
        <strong>Calldata behind the share ({shown.researchId}, read {shown.readAt}):</strong> top seller{" "}
        <TopSellerMention concentration={windowA.concentration} /> accounts for {accountsForClause(windowA, "count")} and{" "}
        {accountsForClause(windowA, "value")}; in the penny band ({shown.band.label},{" "}
        {formatCount(shown.band.transfers)} transfers) {shown.claim}. Transfers to AX1&apos;s payTo:{" "}
        {formatCount(shown.ax1.transferWithAuthorization)} of {formatCount(shown.ax1.transfers)} used EIP-3009 and{" "}
        {formatCount(shown.ax1.plainTransfer)} used a plain transfer;
        <br />
        {shown.note}
      </p>

      <p style={{ margin: "16px 0 0", fontSize: 12, lineHeight: 1.85, color: "#f2f3f6" }}>
        Method detail: {share.method}
      </p>
    </div>
  );
}

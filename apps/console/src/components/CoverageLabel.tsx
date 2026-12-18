import type { CSSProperties } from "react";
import type { NetworkCoverage } from "@/lib/network-coverage";

/**
 * **The network label that has to sit beside a published figure (#690).**
 *
 * One component so the three surfaces cannot word the same coverage differently, and so a reader
 * sees "Base only" / "multi-chain: Base, Solana" / "source-reported, chain undocumented" / "coverage unstated" rather than having to infer
 * it. The stable attribute carries the figure id, which is what `scripts/check-network-coverage.mjs`
 * scans for: a registered figure without one is a figure shipping without its scope.
 */
const STYLE: CSSProperties = {
  display: "inline-block",
  marginTop: 3,
  fontSize: 11.5,
  lineHeight: 1.45,
  opacity: 0.7,
};

export function CoverageLabel({
  id,
  coverage,
  compact = false,
  style,
}: {
  /** One of `PUBLISHED_FIGURES`' ids. */
  id: string;
  coverage: NetworkCoverage;
  /** Drop the explanatory sentence, keep the label — for a dense table header. */
  compact?: boolean;
  style?: CSSProperties;
}) {
  return (
    <span
      data-network-coverage={id}
      data-coverage-kind={coverage.kind}
      style={{ ...STYLE, ...style }}
    >
      <strong>{coverage.label}</strong>
      {compact ? null : <> — {coverage.statement}</>}
    </span>
  );
}

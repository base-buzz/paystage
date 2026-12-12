/**
 * Fixture: a demand figure rendered with no scope caption. `check-demand-labels.mjs` must fail this shape.
 */
export function UnlabelledDemandFigure() {
  return <div>{formatCoverage(0.42)}</div>;
}

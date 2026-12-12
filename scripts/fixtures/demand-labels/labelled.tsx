import { DemandScope } from "@/components/DemandScope";

/**
 * Fixture: the same demand figure with the scope caption. `check-demand-labels.mjs` must pass this shape.
 */
export function LabelledDemandFigure() {
  return (
    <div>
      <DemandScope source="our probes" />
      {formatCoverage(0.42)}
    </div>
  );
}

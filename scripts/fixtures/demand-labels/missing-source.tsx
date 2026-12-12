/**
 * Fixture: the caption is present but names no source. A figure that does not say where it came from is still
 * unreadable, so the guard must fail this shape.
 */
export function SourcelessDemandFigure() {
  return (
    <div>
      <DemandScope />
      {formatCoverage(0.42)}
    </div>
  );
}

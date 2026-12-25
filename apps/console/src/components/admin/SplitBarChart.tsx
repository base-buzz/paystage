/**
 * A horizontal stacked bar list: closures per day split merged-on-attempt vs needed-a-rebase (#1221).
 * Bars are proportional to the largest day's total; every row prints the total and the legend names both
 * segments, so the split is readable without colour alone.
 */
export interface SplitBarRow {
  key: string;
  onAttempt: number;
  neededRebase: number;
  total: number;
}

export function SplitBarChart({
  data,
  emptyText = "no closures in this window",
}: {
  data: readonly SplitBarRow[];
  emptyText?: string;
}) {
  if (data.length === 0) {
    return (
      <p className="admin-meta" style={{ margin: 0 }}>
        {emptyText}
      </p>
    );
  }
  const top = Math.max(1, ...data.map((d) => d.total));
  return (
    <div className="admin-split-chart">
      <div className="admin-legend" aria-hidden="true">
        <span className="admin-legend-item">
          <i className="admin-legend-swatch admin-legend-on" />
          merged on attempt
        </span>
        <span className="admin-legend-item">
          <i className="admin-legend-swatch admin-legend-rebase" />
          needed a rebase
        </span>
      </div>
      <ul className="admin-split-list">
        {data.map((row) => {
          const onPct = row.total === 0 ? 0 : (row.onAttempt / top) * 100;
          const rebasePct = row.total === 0 ? 0 : (row.neededRebase / top) * 100;
          return (
            <li key={row.key} className="admin-split-row" data-row={row.key}>
              <span className="admin-split-day">{row.key}</span>
              <span
                className="admin-split-track"
                title={`${row.onAttempt} merged on attempt, ${row.neededRebase} needed a rebase`}
              >
                {row.onAttempt > 0 && <span className="admin-split-seg admin-split-on" style={{ width: `${onPct}%` }} />}
                {row.neededRebase > 0 && <span className="admin-split-seg admin-split-rebase" style={{ width: `${rebasePct}%` }} />}
              </span>
              <span className="admin-split-total" data-figure data-value={row.total}>
                {row.total}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

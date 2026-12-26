/**
 * Claim-age histogram with the TTL line drawn (#1221).
 *
 * Every bin is a column with its count printed, equal-width, so the TTL boundary is a vertical line
 * at the edge of the bins up to `ttlMinutes`; the overflow column past the TTL is tinted to make a
 * stale claim population visible without reading the numbers. Values are printed, not hover-only,
 * so the chart is legible in greyscale and to a screen reader.
 */
export interface ClaimAgeBin {
  key: string;
  label: string;
  fromMin: number;
  toMin: number | null;
  count: number;
  pastTtl: boolean;
}

export function ClaimAgeChart({
  bins,
  ttlMinutes,
  n,
  emptyText = "no claims held in this snapshot",
}: {
  bins: readonly ClaimAgeBin[];
  ttlMinutes: number;
  n: number;
  emptyText?: string;
}) {
  if (bins.length === 0 || n === 0) {
    return (
      <p className="admin-meta" style={{ margin: 0 }}>
        {emptyText}
      </p>
    );
  }
  const max = Math.max(1, ...bins.map((bin) => bin.count));
  const firstPast = bins.findIndex((bin) => bin.fromMin >= ttlMinutes);
  const ttlPct = bins.length === 0 ? 100 : Math.max(0, Math.min(100, ((firstPast >= 0 ? firstPast : bins.length) / bins.length) * 100));
  const columns = `repeat(${bins.length}, minmax(0, 1fr))`;
  return (
    <div className="admin-histogram" data-histogram data-ttl-minutes={ttlMinutes}>
      <div className="admin-histogram-bars" role="img" aria-label={`Claim age histogram for ${n} claims with TTL at ${ttlMinutes} minutes`} style={{ gridTemplateColumns: columns }}>
        <span className="admin-histogram-ttl" style={{ left: `${ttlPct}%` }} aria-hidden="true" />
        <span className="admin-histogram-ttl-label" style={{ left: `${ttlPct}%` }} aria-hidden="true">
          TTL {ttlMinutes}m
        </span>
        {bins.map((bin) => {
          const height = bin.count === 0 ? 0 : Math.max(4, Math.round((bin.count / max) * 100));
          return (
            <div
              key={bin.key}
              className={`admin-histogram-col${bin.pastTtl ? " is-past" : ""}`}
              data-bin={bin.key}
              data-past-ttl={bin.pastTtl ? "true" : "false"}
              title={`${bin.label}: ${bin.count} claim${bin.count === 1 ? "" : "s"}`}
            >
              <span className="admin-histogram-count" data-figure data-value={bin.count}>
                {bin.count}
              </span>
              <span className="admin-histogram-track">
                {bin.count > 0 && <span className="admin-histogram-bar" style={{ height: `${height}%` }} />}
              </span>
            </div>
          );
        })}
      </div>
      <div className="admin-histogram-axis" aria-hidden="true" style={{ gridTemplateColumns: columns }}>
        {bins.map((bin) => {
          const label = bin.pastTtl ? `${ttlMinutes}+` : bin.fromMin % 30 === 0 ? `${bin.fromMin}m` : "";
          return (
            <span key={bin.key} className="admin-histogram-tick">
              {label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

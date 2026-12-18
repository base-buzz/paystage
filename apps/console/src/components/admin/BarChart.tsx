/**
 * A horizontal bar list — the only chart the entry page needs.
 *
 * No chart library: five of these on a page would justify a dependency and a bundle, and for a distribution of 106 rows the value is the
 * comparison, not the axes. Bars are proportional to the largest count and every row prints its own number, so the chart is readable in
 * greyscale and to a screen reader.
 */
export function BarChart({
  title,
  data,
  max = 0,
  meta,
  bare = false,
  emptyText = "No rows.",
  formatValue,
  labelWidth,
  valueWidth,
}: {
  title: string;
  data: readonly { key: string; count: number; display?: string }[];
  max?: number;
  meta?: string;
  /** Render only the bars, for a caller that already supplies the card frame (and its as-of/window/n). */
  bare?: boolean;
  emptyText?: string;
  /** Render a row's number as text (e.g. money). The bar itself still compares the raw count. */
  formatValue?: (value: number) => string;
  /** Optional CSS track widths, so multi-row charts share one bar scale and one right-aligned number column. */
  labelWidth?: string;
  valueWidth?: string;
}) {
  const top = max || Math.max(1, ...data.map((d) => d.count));
  const bars = (
    <>
      {data.length === 0 && <p className="admin-meta">{emptyText}</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {data.map((d) => (
          <li key={d.key} style={{ display: "grid", gridTemplateColumns: `${labelWidth ?? "minmax(6rem, 10rem)"} 1fr ${valueWidth ?? "auto"}`, gap: 8, alignItems: "center" }}>
            <span className="admin-meta" style={{ margin: 0 }}>
              {d.key}
            </span>
            {d.count > 0 ? (
              <span
                aria-hidden
                style={{
                  display: "block",
                  height: 8,
                  borderRadius: 999,
                  background: "var(--admin-active)",
                  width: `${Math.max(2, Math.round((d.count / top) * 100))}%`,
                  border: "1px solid var(--admin-ring)",
                }}
              />
            ) : (
              // A zero row gets no mark: a two-percent stub is still a bar, and "none" must not look like a value.
              <span aria-hidden />
            )}
            <span data-figure data-value={d.display ?? (formatValue ? formatValue(d.count) : d.count)} style={{ fontSize: "var(--admin-fs-label)", color: "var(--muted)", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
              {d.display ?? (formatValue ? formatValue(d.count) : d.count)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
  if (bare) return bars;
  return (
    <section className="admin-card admin-card-pad">
      <h2 className="admin-section" style={{ marginTop: 0, marginBottom: 2 }}>
        {title}
      </h2>
      <p className="admin-meta" style={{ marginBottom: 10 }}>
        {meta ?? `${data.length} value${data.length === 1 ? "" : "s"} · current read`}
      </p>
      {bars}
    </section>
  );
}

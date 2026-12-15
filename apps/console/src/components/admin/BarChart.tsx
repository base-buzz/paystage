/**
 * A horizontal bar list — the only chart the entry page needs.
 *
 * No chart library: five of these on a page would justify a dependency and a bundle, and for a distribution of 106 rows the value is the
 * comparison, not the axes. Bars are proportional to the largest count and every row prints its own number, so the chart is readable in
 * greyscale and to a screen reader.
 */
export function BarChart({ title, data, max = 0, meta }: { title: string; data: readonly { key: string; count: number }[]; max?: number; meta?: string }) {
  const top = max || Math.max(1, ...data.map((d) => d.count));
  return (
    <section className="admin-card admin-card-pad">
      <h2 className="admin-section" style={{ marginTop: 0, marginBottom: 2 }}>
        {title}
      </h2>
      <p className="admin-meta" style={{ marginBottom: 10 }}>
        {meta ?? `${data.length} value${data.length === 1 ? "" : "s"} · current read`}
      </p>
      {data.length === 0 && <p className="admin-meta">No rows.</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {data.map((d) => (
          <li key={d.key} style={{ display: "grid", gridTemplateColumns: "minmax(6rem, 10rem) 1fr auto", gap: 8, alignItems: "center" }}>
            <span className="admin-meta" style={{ margin: 0 }}>
              {d.key}
            </span>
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
            <span style={{ fontSize: "var(--admin-fs-label)", color: "var(--muted)", textAlign: "right" }}>{d.count}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

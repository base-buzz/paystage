import type { TelemetryEvent } from "@/lib/types";
import {
  emptyProvenanceCounts,
  PROVENANCE_LABELS,
  PROVENANCE_TITLES,
} from "@/lib/provenance";

function basescanUrl(network: string | null, tx: string): string {
  const n = (network ?? "").toLowerCase();
  const host = n.includes("84532") || n.includes("sepolia")
    ? "https://sepolia.basescan.org"
    : "https://basescan.org";
  return `${host}/tx/${tx}`;
}

const BADGE_CLASS: Record<TelemetryEvent["source"], string> = {
  "dev-loadgen": "badge badge-synth",
  "our-probe": "badge badge-test",
  "operator-agent": "badge badge-real",
  "unknown-agent": "badge badge-test",
};

function sourceBadge(source: TelemetryEvent["source"]) {
  return (
    <span className={BADGE_CLASS[source]} title={PROVENANCE_TITLES[source]}>
      {source}
    </span>
  );
}

export function EventFeed({ events }: { events: TelemetryEvent[] }) {
  const counts = emptyProvenanceCounts();
  for (const event of events) counts[event.source] += 1;
  const breakdown = PROVENANCE_LABELS.map((label) => `${label} ${counts[label]}`).join(" · ");

  return (
    <section className="panel" style={{ padding: 16 }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          marginBottom: 12,
        }}
      >
        <h2 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>
          Event feed
        </h2>
        <span style={{ fontSize: 12, color: "var(--muted)", textAlign: "right" }}>
          {events.length} recent · {breakdown}
        </span>
      </header>

      {events.length === 0 ? (
        <p style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>
          No events in the last 24h.
        </p>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "grid",
            gap: 6,
            maxHeight: 360,
            overflowY: "auto",
          }}
        >
          {events.map((e) => (
            <li
              key={e.id}
              style={{
                display: "grid",
                gridTemplateColumns: "auto 1fr auto",
                gap: 10,
                alignItems: "center",
                padding: "6px 8px",
                borderRadius: 6,
                background: "var(--panel-2)",
                fontSize: 12,
              }}
            >
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                {sourceBadge(e.source)}
                <span style={{ color: "var(--muted)" }}>{e.kind}</span>
              </div>
              <div
                style={{
                  color: "var(--muted)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {e.route ?? e.message ?? "—"}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  color: "var(--muted)",
                  // Right-anchored and tabular so the time is the same column on every row;
                  // the vision review read the ragged right edge as misaligned data.
                  justifyContent: "flex-end",
                  flexWrap: "wrap",
                  rowGap: 2,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span
                  style={{
                    minWidth: 78,
                    textAlign: "right",
                    color:
                      e.status === "ok" || e.status === "success"
                        ? "var(--good)"
                        : e.status === "error" || e.status === "failed"
                          ? "var(--bad)"
                          : "var(--muted)",
                  }}
                >
                  {e.status}
                </span>
                <span style={{ minWidth: 48, textAlign: "right" }}>
                  {e.latency_ms != null ? `${e.latency_ms}ms` : "—"}
                </span>
                {e.tx_hash ? (
                  <a
                    className="link"
                    href={basescanUrl(e.route, e.tx_hash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ minHeight: "auto", fontSize: 12, minWidth: 20, textAlign: "right" }}
                  >
                    tx
                  </a>
                ) : (
                  <span aria-hidden style={{ minWidth: 20, textAlign: "right" }}>
                    —
                  </span>
                )}
                <span style={{ minWidth: 64, textAlign: "right" }}>
                  {new Date(e.created_at).toISOString().slice(11, 19)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

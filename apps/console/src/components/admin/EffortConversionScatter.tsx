import type { EffortConversionData, EffortConversionPoint } from "@/lib/property-value";
import { EFFORT_WINDOW_DAYS } from "@/lib/property-value";

/**
 * The effort-vs-conversion scatter (#1000), as one card's body.
 *
 * No chart library: six points and two axes do not justify a bundle, and the value here is the
 * comparison, not interaction. The drawing is an SVG with a text table beside it, so a reader who
 * cannot see the marks gets the same numbers.
 *
 * Three rules are encoded here rather than left to the component's good intentions:
 *
 *  1. **A point is placed only when both values are measured.** An unknown is never drawn at 0,
 *     because the origin is a claim ("nothing closed, nothing converted") and an unknown is not.
 *     Unknowns go to their own lane below the plot, hollow, each naming which axis is missing.
 *  2. **A measured zero is placed at the axis**, and is solid: the loop reporting zero closures is
 *     a measurement. Only an unread value is unknown.
 *  3. **The axes are labelled with their source and the point count**, and the caption names both
 *     sources and the 30-day window. A chart whose caption does not say where its numbers came from
 *     is decoration.
 */

const WIDTH = 640;
const HEIGHT = 300;
const PAD = { top: 16, right: 24, bottom: 42, left: 64 };

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const scaled = value / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Short property labels for the mark beside a point; the full domain is in the table and the title. */
function shortName(domain: string): string {
  return domain.replace(/\.(xyz|com|app|fun)$/, "");
}

function Plot({ points }: { points: EffortConversionPoint[] }) {
  const placed = points.filter((point) => point.state === "solid");
  const maxX = niceMax(Math.max(0, ...placed.map((point) => point.rowsClosed ?? 0)));
  const maxY = niceMax(Math.max(0, ...placed.map((point) => point.conversions ?? 0)));
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  // Inset past the mark's radius: a measured zero belongs on the axis, but a circle drawn exactly
  // on it is half outside the plot and reads as clipped, and a mark tangent to the border still
  // read as cut off in the vision review (2026-12-22, 2026-12-24).
  const R = 6;
  const INSET = R + 4;
  const x = (value: number) => PAD.left + INSET + (value / maxX) * (plotW - 2 * INSET);
  const y = (value: number) => PAD.top + plotH - INSET - (value / maxY) * (plotH - 2 * INSET);

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`Effort versus conversion, ${placed.length} of ${points.length} properties with both values measured`}
      data-scatter-svg
      style={{ width: "100%", height: "auto", display: "block" }}
    >
      <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} fill="none" stroke="var(--border)" />
      {[0, 0.5, 1].map((fraction) => {
        const value = maxY * fraction;
        return (
          <g key={`y-${fraction}`}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(value)}
              y2={y(value)}
              stroke="var(--border)"
              strokeDasharray={fraction === 0 ? undefined : "3 4"}
            />
            <text x={PAD.left - 8} y={y(value) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">
              {Number.isInteger(value) ? value : value.toFixed(1)}
            </text>
          </g>
        );
      })}
      {[0, 0.5, 1].map((fraction) => {
        const value = maxX * fraction;
        return (
          <g key={`x-${fraction}`}>
            <line
              y1={PAD.top}
              y2={PAD.top + plotH}
              x1={x(value)}
              x2={x(value)}
              stroke="var(--border)"
              strokeDasharray={fraction === 0 ? undefined : "3 4"}
            />
            <text x={x(value)} y={PAD.top + plotH + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
              {fraction === 0 ? "" : Number.isInteger(value) ? value : value.toFixed(1)}
            </text>
          </g>
        );
      })}
      <text x={PAD.left + plotW / 2} y={HEIGHT - 4} textAnchor="middle" fontSize={11} fill="var(--muted)">
        rows closed · last {EFFORT_WINDOW_DAYS} days (loop API)
      </text>
      <text
        x={12}
        y={PAD.top + plotH / 2}
        textAnchor="middle"
        fontSize={11}
        fill="var(--muted)"
        transform={`rotate(-90 12 ${PAD.top + plotH / 2})`}
      >
        conversions (events)
      </text>
      {placed.map((point) => (
        <g key={point.property} data-point={point.property} data-point-state="solid">
          <title>{`${point.property}: ${point.rowsClosed} rows closed, ${point.conversions} conversions`}</title>
          <circle cx={x(point.rowsClosed ?? 0)} cy={y(point.conversions ?? 0)} r={R} fill="var(--accent)" stroke="var(--text)" strokeWidth={1.5} />
          {/* The label flips to the left of its mark when it would run past the right edge, and sits
              above a mark on the x-axis, where there is no room for a baseline and descenders. */}
          <text
            x={x(point.rowsClosed ?? 0) + (x(point.rowsClosed ?? 0) > WIDTH - PAD.right - 90 ? -10 : 10)}
            y={(point.conversions ?? 0) === 0 ? y(point.conversions ?? 0) - 14 : y(point.conversions ?? 0) + 4}
            textAnchor={x(point.rowsClosed ?? 0) > WIDTH - PAD.right - 90 ? "end" : "start"}
            fontSize={12}
            fontWeight={600}
            fill="var(--text)"
          >
            {shortName(point.property)}
          </text>
        </g>
      ))}
    </svg>
  );
}

function UnknownLane({ points }: { points: EffortConversionPoint[] }) {
  if (points.length === 0) return null;
  return (
    <div style={{ marginTop: "var(--admin-gap-3)" }} data-unknown-lane>
      <span className="admin-label">Not measured · drawn hollow, never at 0</span>
      <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0, display: "grid", gap: 6 }}>
        {points.map((point) => (
          <li
            key={point.property}
            data-point={point.property}
            data-point-state="hollow"
            style={{ display: "flex", alignItems: "baseline", gap: 8, fontSize: 12, color: "var(--muted)" }}
          >
            <span
              aria-hidden
              style={{
                display: "inline-block",
                flex: "0 0 auto",
                width: 10,
                height: 10,
                borderRadius: 999,
                border: "2px solid var(--muted)",
                background: "transparent",
                transform: "translateY(1px)",
              }}
            />
            <span style={{ color: "var(--text)", overflowWrap: "normal", whiteSpace: "nowrap" }}>{point.property}</span>
            <span>· {point.unknownReason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ValueList({ points }: { points: EffortConversionPoint[] }) {
  // Each property is one grid row. `auto-fit` gives four equal columns on a wide card and one
  // full-width column on a 358px card (a 200px minimum does not fit two 172px tracks plus the gap),
  // so no label ("conversions", "unknown") breaks mid-word and every value sits on one right edge
  // per cell (vision review, 2026-12-24).
  return (
    <ul
      style={{ listStyle: "none", margin: "var(--admin-gap-2) 0 0", padding: 0, display: "grid", gap: 0 }}
      aria-label="Each property's rows closed, conversions and conversion value"
    >
      {points.map((point) => (
        <li
          key={point.property}
          data-row={point.property}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))",
            gap: "4px 12px",
            alignItems: "baseline",
            fontSize: 13,
            padding: "6px 0",
            borderTop: "1px solid color-mix(in srgb, var(--border) 55%, transparent)",
          }}
        >
          <strong style={{ overflowWrap: "normal", whiteSpace: "nowrap" }}>{point.property}</strong>
          <span className="admin-meta" style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr auto", gap: 8, whiteSpace: "nowrap", overflowWrap: "normal" }}>
            <span>rows closed</span>
            <b style={{ color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{point.rowsClosed === null ? "unknown" : point.rowsClosed}</b>
          </span>
          <span className="admin-meta" style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr auto", gap: 8, whiteSpace: "nowrap", overflowWrap: "normal" }}>
            <span>conversions</span>
            <b style={{ color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{point.conversions === null ? "unknown" : point.conversions}</b>
          </span>
          <span className="admin-meta" style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr auto", gap: 8, whiteSpace: "nowrap", overflowWrap: "normal" }}>
            <span>value</span>
            <b style={{ color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{point.conversionValue === null ? "unknown" : point.conversionValue}</b>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The whole card body: marks, unknown lane, table, caption. */
export function EffortConversionScatter({ data }: { data: EffortConversionData }) {
  if (data.state === "unavailable") {
    return (
      <div data-scatter-state="unavailable">
        <p className="admin-meta" style={{ marginTop: 0 }}>
          No point is drawn, because half a scatter is not a scatter:
        </p>
        <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
          {data.missing.map((entry) => (
            <li key={entry.source}>
              <strong>{escapeXml(entry.source)}</strong> — {escapeXml(entry.reason)}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const solid = data.points.filter((point) => point.state === "solid");
  const hollow = data.points.filter((point) => point.state === "hollow");

  return (
    <div
      data-scatter-state="measured"
      data-rows-basis={data.rowsBasis}
      data-conversions-window={data.conversionsWindow}
      style={{ display: "grid", gap: "var(--admin-gap-2)", minWidth: 0 }}
    >
      <Plot points={data.points} />
      <UnknownLane points={hollow} />
      <ValueList points={data.points} />
      <p className="admin-meta" style={{ marginBottom: 0 }} data-scatter-caption>
        {data.caption}
      </p>
      <p className="admin-meta" style={{ marginBottom: 0 }} data-scatter-asof>
        rows as of {data.rowsAsOf} · conversions {data.conversionsSince} to {data.conversionsUntil} ·{" "}
        {solid.length} of {data.points.length} points placed
      </p>
    </div>
  );
}

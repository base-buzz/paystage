import { AreaLine } from "@/components/charts/AreaLine";
import { deriveLoopTelemetrySeries, readLoopTelemetry, type LoopTelemetrySeries } from "@/lib/loop-telemetry";

/**
 * The loop's four performance series on the dashboard root (#994).
 *
 * The host view (`loop.loop_perf_hourly`) reports one row per hour; this panel draws four of its columns, **not one axis with four units**:
 * closures per hour are counts, goodput is a ratio, jam is a 0/1 fact and lanes are a count. Each card prints its latest value and a
 * decorative sparkline, the same convention as the KPI cards above it, so a reader can tell a measurement from a number without consulting
 * a legend.
 *
 * The panel reads through `readLoopTelemetry`, the same module the route proxies with, so the page and `/api/admin/loop-telemetry` cannot
 * parse two different payloads. It is rendered only on the signed-in dashboard: signed out, the page never calls it, so there are no
 * numbers in the HTML.
 */

const NZ_HOUR = new Intl.DateTimeFormat("en-NZ", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
  timeZoneName: "short",
});

function hourLabel(iso: string): string {
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? NZ_HOUR.format(at) : iso;
}

function formatComputedAt(iso: string | null): string {
  if (!iso) return "—";
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? NZ_HOUR.format(at) : "—";
}

function lastValue(series: readonly number[]): number | null {
  for (let index = series.length - 1; index >= 0; index -= 1) {
    const value = series[index];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function count(value: number | null): string {
  return value === null ? "—" : new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 0 }).format(value);
}

function ratio(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function ChartCard({
  series,
  field,
  label,
  headline,
  note,
  kind = "area",
}: {
  series: LoopTelemetrySeries;
  field: "closures_per_hour" | "goodput" | "jam" | "lanes";
  label: string;
  headline: string;
  note: string;
  kind?: "area" | "line" | "bar";
}) {
  const points =
    field === "closures_per_hour"
      ? series.closuresPerHour
      : field === "goodput"
        ? // An hour with no attempts has no goodput; omit it rather than draw 0% as a collapse.
          series.goodput.filter((value): value is number => value !== null)
        : field === "jam"
          ? series.jam
          : series.lanes;
  const hours =
    field === "goodput"
      ? series.hours.filter((_, index) => series.goodput[index] !== null)
      : series.hours;

  return (
    <article
      className="admin-card admin-card-pad"
      data-loop-series={field}
      data-host-field={
        field === "closures_per_hour" ? "closed_total" : field === "lanes" ? "max_concurrent_lanes" : field
      }
      style={{ display: "grid", gap: "var(--admin-gap-2)" }}
    >
      <div className="admin-label">{label}</div>
      <strong style={{ fontSize: 26, lineHeight: 1.1, fontWeight: 650, fontVariantNumeric: "tabular-nums" }}>{headline}</strong>
      <AreaLine
        series={[{ name: label, data: points }]}
        categories={hours.map(hourLabel)}
        kind={kind}
        height={44}
        decorative
        ariaLabel={`${label} trend`}
      />
      <div className="admin-meta" style={{ margin: 0 }}>
        {note}
      </div>
    </article>
  );
}

function Panel({ series }: { series: LoopTelemetrySeries }) {
  const latestClosures = lastValue(series.closuresPerHour);
  const latestLanes = lastValue(series.lanes);
  const totalClosures = series.closuresPerHour.reduce((sum, value) => sum + value, 0);
  const jammedHours = series.jam.reduce((sum, value) => sum + value, 0);
  const measuredGoodput = series.goodput.filter((value): value is number => value !== null);
  const latestGoodput = lastValue(measuredGoodput);
  const maxLanes = series.lanes.length > 0 ? Math.max(...series.lanes) : null;

  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
      aria-label="Loop performance"
      style={{ marginBottom: "var(--admin-gap-4)" }}
    >
      <ChartCard
        series={series}
        field="closures_per_hour"
        label="Closures / hour"
        headline={count(latestClosures)}
        note={`closed_total · latest hour · ${count(totalClosures)} over ${series.hours.length}h`}
      />
      <ChartCard
        series={series}
        field="goodput"
        label="Goodput"
        headline={ratio(latestGoodput)}
        note={
          measuredGoodput.length === 0
            ? "goodput · no hour with attempts"
            : `goodput · ${count(measuredGoodput.length)} measured hour${measuredGoodput.length === 1 ? "" : "s"} · ${count(series.closuresPerHour.length)} total`
        }
      />
      <ChartCard
        series={series}
        field="jam"
        label="Jam hours"
        headline={count(jammedHours)}
        note={`jam · queue waiting with nothing closed · ${series.hours.length}h`}
        kind="bar"
      />
      <ChartCard
        series={series}
        field="lanes"
        label="Lanes"
        headline={count(latestLanes)}
        note={maxLanes === null ? "max_concurrent_lanes · no hours" : `max_concurrent_lanes · max ${count(maxLanes)} in ${series.hours.length}h`}
      />
    </div>
  );
}

function Unavailable({ reason }: { reason: "not_configured" | "forbidden" | "unreachable" }) {
  const sentence =
    reason === "not_configured"
      ? "The host loop API is not configured on this deployment (LOOP_API_URL and LOOP_API_TOKEN are not set), so nothing is drawn."
      : reason === "forbidden"
        ? "The host loop API refused the stored token, so nothing is drawn."
        : "The host loop API could not be read, so nothing is drawn.";
  return (
    <section className="admin-card admin-card-pad" data-loop-state={reason} style={{ marginBottom: "var(--admin-gap-4)" }}>
      <div className="admin-label">Loop performance</div>
      <p className="admin-meta" style={{ margin: "6px 0 0" }}>
        {sentence} A chart of zeros would claim the loop stopped, which is not what a failed read says.
      </p>
    </section>
  );
}

export async function LoopPerformance() {
  const read = await readLoopTelemetry();
  if (!read.ok) return <Unavailable reason={read.reason} />;

  const series = deriveLoopTelemetrySeries(read.body);
  if (series.hours.length === 0) {
    return (
      <section className="admin-card admin-card-pad" data-loop-state="no_hours" style={{ marginBottom: "var(--admin-gap-4)" }}>
        <div className="admin-label">Loop performance</div>
        <p className="admin-meta" style={{ margin: "6px 0 0" }}>
          The host loop API returned no hourly rows, so nothing is drawn. An empty chart would read as zero closures.
        </p>
      </section>
    );
  }

  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap", marginBottom: "var(--admin-gap-2)" }}>
        <h2 className="admin-section" style={{ margin: 0 }}>
          Loop performance
        </h2>
        <span className="admin-meta" style={{ margin: 0 }}>
          loop.telemetry · last {series.hours.length}h · generated {formatComputedAt(series.generatedAt)}
        </span>
      </div>
      <Panel series={series} />
    </>
  );
}

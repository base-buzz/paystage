import { BarChart } from "@/components/admin/BarChart";
import { ReferralMatrix } from "@/components/admin/ReferralMatrix";
import { SignInModal } from "@/components/admin/SignInModal";
import {
  AbsenceBanner,
  EmptyTab,
  Panel,
  PanelGrid,
  ProvenanceSplit,
  provenanceSplitRows,
  ZeroPill,
} from "@/components/admin/tabs/parts";
import { ActionTable } from "@/components/admin/ActionTable";
import { AreaLine } from "@/components/charts/AreaLine";
import {
  readOverview,
  type DecisionChart,
  type Fire,
  type Kpi,
  type LoopChart,
  type OverviewPayload,
  type OverviewWindow,
  type ZeroState,
} from "@/lib/admin-overview";
import type { ActionTable as ActionTableData } from "@/lib/admin-actions";
import { adminFixtureMode, fixtureOverview, fixtureProspects, fixtureReferralMatrix } from "@/lib/admin-fixtures";
import { EMPTY_REFERRAL_STATE, loadReferralMatrix, type ReferralMatrixState } from "@/lib/referral-matrix";
import { prospectStats, type ProspectStats } from "@/lib/prospects-query";
import { formatInteger, formatUsdc } from "@/lib/admin-format";

/**
 * The `now` tab: the operator's first ninety seconds (operator, 2026-12-12).
 *
 * The page opens with the question that decides the day — **is anything on fire** — then the four numbers
 * from plan §3, then the researched-target charts that were already here. The five BarCharts stay; the
 * overview sits above them rather than replacing a chart that still works.
 *
 * This is the only tab that queries. The shell renders it only when `?tab=now` (the default) is active, so
 * the other five tabs cost no aggregate read — the freshness rule holds by construction, not by caching.
 */

/** The chart grid's shape, so the signed-out frame is the same page and not a different one. */
const CHART_SLOTS = [
  { title: "By dataset type", meaning: "How the researched targets split by the kind of data they sell." },
  { title: "By state or jurisdiction", meaning: "Where the targets are registered or based." },
  { title: "Time to monetise", meaning: "How long each target would take to turn into a paying surface." },
  { title: "Demand proxy (paying agents / 7d)", meaning: "Observed paying agents per target over the last seven days." },
  { title: "Verdict", meaning: "The research verdict recorded for each target." },
] as const;

/** The four KPI cards, by name, so the signed-out frame shows the real instruments rather than "KPI". */
const KPI_SLOTS = [
  { key: "paid_calls", label: "Paid calls" },
  { key: "usdc_settled", label: "USDC settled" },
  { key: "loop_closures", label: "Loop closures" },
  { key: "guard_refusals", label: "Guard refusals" },
] as const;

/** One line per card: what the number is, not what it feels like. */
const KPI_COPY: Record<string, string> = {
  paid_calls: "calls the guard approved for payment in this window",
  usdc_settled: "USDC value of settled calls in this window",
  loop_closures: "backlog rows the loop closed, as the loop API reports them",
  guard_refusals: "calls the guard refused before signing in this window",
};

function kpiCopy(key: string): string {
  return KPI_COPY[key] ?? "a measurement from the overview read";
}

const NZ_TIME = new Intl.DateTimeFormat("en-NZ", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
  timeZoneName: "short",
});

/** `04:41 NZDT`, computed rather than hand-added: the offset changes twice a year. */
function formatComputedAt(iso: string | null): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "—";
  return NZ_TIME.format(at);
}

function formatValue(kpi: Kpi): string {
  if (kpi.value === null) return "—";
  if (kpi.key === "usdc_settled") {
    return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 6 }).format(kpi.value);
  }
  return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 0 }).format(kpi.value);
}

function FireBanner({ fire, reasons = fire.reasons }: { fire: Fire; reasons?: string[] }) {
  const tone =
    fire.status === "ok" ? "var(--lp-mint)" : fire.status === "attention" ? "var(--lp-amber)" : "var(--muted)";
  const label = fire.status === "ok" ? "OK" : fire.status === "attention" ? "ATTENTION" : "UNKNOWN";
  const headline =
    fire.status === "ok"
      ? "Nothing on fire."
      : fire.status === "attention"
        ? "Something needs attention."
        : "The fire check could not be completed.";

  return (
    <section
      className="admin-card admin-card-pad"
      role="status"
      data-fire-status={fire.status}
      style={{ borderLeft: `4px solid ${tone}`, marginBottom: "var(--admin-gap-4)" }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
        <span className="admin-label" style={{ color: tone }}>
          {label}
        </span>
        <strong style={{ fontSize: "var(--admin-fs-body)" }}>{headline}</strong>
        {reasons.length > 0 && (
          <span className="admin-meta" style={{ margin: 0, flex: "1 1 28ch" }}>
            {reasons.join(" · ")}
          </span>
        )}
      </div>
    </section>
  );
}

function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta === null) {
    return (
      <span
        className="admin-chip"
        title="No previous equal window to compare"
        style={{ color: "var(--muted)", borderColor: "var(--border)", margin: 0 }}
      >
        — no prior window
      </span>
    );
  }
  const arrow = delta > 0 ? "▲" : delta < 0 ? "▼" : "•";
  return (
    <span
      className="admin-chip"
      title="Change against the previous equal window"
      style={{ color: "var(--text)", borderColor: "var(--border)", margin: 0 }}
    >
      {arrow} {Math.abs(delta).toFixed(1)}%
    </span>
  );
}

function KpiCard({ kpi, window }: { kpi: Kpi; window: OverviewWindow }) {
  return (
    <article
      className="admin-card admin-card-pad"
      data-kpi={kpi.key}
      data-panel={`now-${kpi.key}`}
      data-as-of={kpi.computed_at ?? "unknown"}
      data-window={window}
      data-n={kpi.n === null ? "unknown" : String(kpi.n)}
      style={{ display: "grid", gap: "var(--admin-gap-2)" }}
    >
      <div className="admin-label">{kpi.label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-2)", flexWrap: "wrap" }}>
        <strong
          data-figure
          data-value={formatValue(kpi)}
          style={{
            fontSize: 30,
            lineHeight: 1.1,
            fontWeight: 650,
            letterSpacing: "-0.01em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {formatValue(kpi)}
        </strong>
        {kpi.value === null ? (
          <span className="admin-meta" style={{ margin: 0 }} data-kpi-unread="true">
            not measured — the source did not answer
          </span>
        ) : (
          <DeltaBadge delta={kpi.delta_pct} />
        )}
        {kpi.value === 0 && (
          <ZeroPill id={`kpi-${kpi.key}-zero`} label="0 — measured, none in this window">
            0 in this window
          </ZeroPill>
        )}
      </div>
      {kpi.provenance && (
        <ProvenanceSplit
          id={`now-${kpi.key}`}
          rows={provenanceSplitRows(
            kpi.provenance.values,
            kpi.provenance.kind === "usdc" ? formatUsdc : formatInteger,
          )}
          label={`Provenance split for ${kpi.label}`}
        />
      )}
      {/* Decoration over a number the card already prints: no axes, no tooltip (admin-dashboard-v2 §4).
          An unread KPI draws no trend: a flat zero line would be a measurement this card did not make.
          The sparkline's fixed height is kept so the card's meta line does not jump between cards. */}
      <div style={{ height: 48 }} aria-hidden={kpi.value === null}>
        {kpi.value !== null && (
          <AreaLine
            series={[{ name: kpi.label, data: kpi.series.map((value) => value ?? 0) }]}
            categories={kpi.series.map((_, index) => `${index + 1}`)}
            kind="area"
            height={48}
            decorative
            ariaLabel={`${kpi.label} trend`}
          />
        )}
      </div>
      <p style={{ margin: 0, fontSize: "var(--admin-fs-body)" }} data-panel-meaning="true">{kpiCopy(kpi.key)}</p>
      <div className="admin-meta" style={{ margin: 0 }} data-panel-meta="true">
        {kpi.source} · {window} · n {kpi.n === null ? "not reported" : kpi.n} · as of {formatComputedAt(kpi.computed_at)}
      </div>
      {kpi.note && (
        <div className="admin-meta" style={{ margin: 0 }}>
          {kpi.note}
        </div>
      )}
    </article>
  );
}

function ZeroPills({ states }: { states: ZeroState[] }) {
  if (states.length === 0) return null;
  return (
    <div className="admin-chips" aria-label="Zero states" style={{ margin: 0, justifyContent: "flex-end" }}>
      {states.map((state) => (
        <ZeroPill key={state.key} id={`zero-state-${state.key}`} label={`${state.label}: ${state.caption}`}>
          {state.label}: {state.caption}
        </ZeroPill>
      ))}
    </div>
  );
}

/**
 * Plan §3 chart 1 — decisions over time as a stacked area, with the printed total for every band.
 *
 * Greyscale rule: the three bands separate by luminance step *and* stroke pattern, and each band's
 * total is printed above the chart. No value is hover-only, so the chart reads as a table with a shape.
 * Zero decisions is a pill, not a flat line posing as a quiet week.
 */
function DecisionsChartCard({ chart }: { chart: DecisionChart }) {
  const totals = chart.series.map((band) => ({
    label: band.label,
    total: band.values.reduce((sum, value) => sum + value, 0),
  }));
  return (
    <section
      className="admin-card admin-card-pad"
      data-chart="decisions"
      data-window={chart.window}
      data-as-of={chart.computed_at ?? "unknown"}
      data-chart-state={chart.state}
      style={{ display: "grid", gap: "var(--admin-gap-2)", minWidth: 0 }}
    >
      <h2 className="admin-section" style={{ margin: 0 }}>
        Decisions over time <span className="admin-title-note">stacked area</span>
      </h2>
      <p className="admin-meaning" style={{ margin: 0 }}>
        Every guard decision, stacked per UTC {chart.window === "24h" ? "hour" : "day"}. Refusals rising while pay
        stays flat is the story; the printed totals are the window sum and the y-axis is per{" "}
        {chart.window === "24h" ? "hour" : "day"}. The bands differ by luminance and fill pattern (solid, hatched,
        ringed), so the stack reads in greyscale.
      </p>
      <div className="admin-chips" data-printed-values="decisions" style={{ margin: 0 }} aria-label="Printed series totals">
        {totals.map((band, index) => (
          <span key={band.label} className="admin-chip" data-series-total={band.label.toLowerCase()}>
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: 14,
                height: 11,
                marginRight: 6,
                verticalAlign: "-2px",
                border: "1px solid var(--text)",
                // The same fill pattern as the band in AreaLine (solid / diagonal hatch / dots), so the
                // key stays distinguishable in greyscale as well as colour.
                ...(index === 0
                  ? { background: "var(--accent)" }
                  : index === 1
                    ? {
                        backgroundColor: "var(--panel)",
                        backgroundImage:
                          "repeating-linear-gradient(45deg, color-mix(in srgb, var(--text) 75%, var(--panel)) 0 2px, var(--panel) 2px 6px)",
                      }
                    : {
                        backgroundColor: "var(--panel)",
                        backgroundImage:
                          "radial-gradient(circle at 3px 3px, transparent 0 1.1px, var(--text) 1.4px 1.9px, transparent 2.2px) 0 0 / 6px 6px",
                      }),
              }}
            />
            {band.label} {band.total.toLocaleString("en-NZ")}{" "}
            <span className="admin-meta" style={{ margin: 0 }}>
              · {index === 0 ? "solid" : index === 1 ? "hatched" : "ringed"}
            </span>
          </span>
        ))}
        <span className="admin-chip">total {chart.total.toLocaleString("en-NZ")}</span>
      </div>
      {chart.buckets.length > 0 && chart.series.length === 3 && (
        <div className="admin-meta" data-printed-series="decisions-latest" style={{ margin: 0 }}>
          Latest bucket {chart.buckets[chart.buckets.length - 1]}: pay{" "}
          {chart.series[0].values[chart.series[0].values.length - 1] ?? 0} · review{" "}
          {chart.series[1].values[chart.series[1].values.length - 1] ?? 0} · refuse{" "}
          {chart.series[2].values[chart.series[2].values.length - 1] ?? 0}
        </div>
      )}
      {chart.state !== "ok" ? (
        <ZeroPill id="decisions-unread" label={chart.note ?? "decisions were not read"}>
          {chart.note ?? "decisions were not read"}
        </ZeroPill>
      ) : chart.total === 0 ? (
        <ZeroPill id="decisions-zero" label="0 decisions — the window is measured and empty">
          0 decisions — the window is measured and empty
        </ZeroPill>
      ) : (
        <AreaLine
          series={chart.series.map((band) => ({ name: band.label, data: band.values }))}
          categories={chart.buckets}
          kind="stacked-area"
          height={240}
          ariaLabel={`Decisions over time, ${chart.window}`}
        />
      )}
      <div className="admin-meta" style={{ margin: 0 }}>
        events · {chart.window} · {chart.n === null ? "row count not reported" : `${chart.n.toLocaleString("en-NZ")} rows read`} · as of{" "}
        {formatComputedAt(chart.computed_at)}
      </div>
      {chart.note && chart.state === "ok" && (
        <div className="admin-meta" style={{ margin: 0 }}>
          {chart.note}
        </div>
      )}
    </section>
  );
}

/**
 * Plan §3 chart 2 — loop throughput against queue depth. The acceptance is encoded in the payload:
 * `axes` names the two scales and `shapes` the line geometry (closures solid with point dots, queue
 * waiting dashed). Jam buckets are shaded, and the jam count and both series' values are printed.
 */
function LoopChartCard({ chart }: { chart: LoopChart }) {
  const hasQueue = chart.queue_waiting.some((value) => value !== null);
  const latestClosures = chart.throughput.length > 0 ? chart.throughput[chart.throughput.length - 1] : null;
  const latestQueue = [...chart.queue_waiting].reverse().find((value): value is number => value !== null) ?? null;
  return (
    <section
      className="admin-card admin-card-pad"
      data-chart="loop"
      data-window={chart.window}
      data-as-of={chart.computed_at ?? "unknown"}
      data-chart-state={chart.state}
      data-axes={chart.axes.join(",")}
      data-shapes={chart.shapes.join(",")}
      style={{ display: "grid", gap: "var(--admin-gap-2)", minWidth: 0 }}
    >
      <h2 className="admin-section" style={{ margin: 0 }}>
        Loop throughput vs queue <span className="admin-title-note">two axes</span>
      </h2>
      <p className="admin-meaning" style={{ margin: 0 }}>
        Solid line with dots = closures per {chart.window === "24h" ? "hour" : "day"} on the left axis. Dashed line = queue
        waiting on the right axis. Shaded bands are hours the loop reported as jammed.
      </p>
      <div className="admin-chips" data-printed-values="loop" style={{ margin: 0 }} aria-label="Printed series values">
        <span className="admin-chip" data-series-total="closures">
          Closures {chart.total_closures.toLocaleString("en-NZ")}
        </span>
        <span className="admin-chip" data-series-total="latest-closures">
          Latest closures {latestClosures === null ? "not reported" : latestClosures.toLocaleString("en-NZ")}
          {chart.buckets.length > 0 ? ` (${chart.buckets[chart.buckets.length - 1]})` : ""}
        </span>
        <span className="admin-chip" data-series-total="latest-queue">
          Latest queue {latestQueue === null ? "not reported" : latestQueue.toLocaleString("en-NZ")}
          {chart.buckets.length > 0 ? ` (${chart.buckets[chart.buckets.length - 1]})` : ""}
        </span>
        <span className="admin-chip" data-series-total="queue">
          Peak queue {chart.peak_queue === null ? "not reported" : chart.peak_queue.toLocaleString("en-NZ")}
        </span>
        <span className="admin-chip" data-series-total="jam">
          Jam {chart.jam_hours} {chart.jam_hours === 1 ? "hour" : "hours"}
        </span>
      </div>
      {chart.state !== "ok" ? (
        <ZeroPill id="loop-chart-unread" label={chart.note ?? "the loop chart was not read"}>
          {chart.note ?? "the loop chart was not read"}
        </ZeroPill>
      ) : chart.reported === 0 ? (
        <ZeroPill id="loop-chart-zero" label="0 reported buckets — the loop API returned no hour in this window">
          no reported loop hour in this window
        </ZeroPill>
      ) : (
        <AreaLine
          series={[{ name: "Closures", data: chart.throughput }]}
          secondary={hasQueue ? [{ name: "Queue waiting", data: chart.queue_waiting }] : undefined}
          splitAxes={hasQueue}
          categories={chart.buckets}
          kind="line"
          height={240}
          shadedBands={chart.jam_buckets}
          ariaLabel={`Loop throughput and queue depth, ${chart.window}, separate axes`}
        />
      )}
      <div className="admin-meta" style={{ margin: 0 }}>
        loop.telemetry · {chart.window} · as of {formatComputedAt(chart.computed_at)}
      </div>
      {chart.note && chart.state === "ok" && (
        <div className="admin-meta" style={{ margin: 0 }}>
          {chart.note}
        </div>
      )}
    </section>
  );
}

/** Plan §3 tier 3 — the actionable list. The row is the click target; the record is one anchor away. */
function ActionsCard({ table }: { table: ActionTableData }) {
  return (
    <section
      className="admin-card admin-card-pad"
      data-action-panel="true"
      data-window={table.window}
      data-as-of={table.computed_at ?? "unknown"}
      data-action-state={table.state}
      style={{ marginTop: "var(--admin-gap-4)" }}
    >
      <h2 className="admin-section" style={{ marginTop: 0 }}>
        Do next <span className="admin-title-note">blocked first, then claimable</span>
      </h2>
      <p className="admin-meaning" style={{ margin: 0 }}>
        Open rows with a blocking gate, ranked by how many open rows share it, then the rows nothing blocks. Click a row to
        open its backlog entry.
      </p>
      {table.state !== "ok" ? (
        <div className="admin-chips" style={{ marginTop: "var(--admin-gap-2)" }}>
          <ZeroPill id="actions-unread" label={table.note ?? "the backlog was not read"}>
            {table.note ?? "the backlog was not read"}
          </ZeroPill>
        </div>
      ) : table.rows.length === 0 ? (
        <div className="admin-chips" style={{ marginTop: "var(--admin-gap-2)" }}>
          <ZeroPill id="actions-zero" label="0 blocked and 0 claimable — the backlog is empty in this read">
            nothing blocked or claimable
          </ZeroPill>
        </div>
      ) : (
        <div style={{ marginTop: "var(--admin-gap-2)" }}>
          <ActionTable rows={table.rows} />
        </div>
      )}
      <div className="admin-meta" style={{ margin: 0, marginTop: "var(--admin-gap-2)" }}>
        backlog_rows · {table.window} ·{" "}
        {table.n === null ? "row count not reported" : `${table.n.toLocaleString("en-NZ")} open rows read`} · as of{" "}
        {formatComputedAt(table.computed_at)}
        {table.note && table.state === "ok" ? ` · ${table.note}` : ""}
      </div>
    </section>
  );
}

/** Signed out, the `now` tab draws the same frame with empty panels rather than querying: no numbers in the HTML. */
export function NowSignedOut() {
  return (
    <>
      <section
        className="admin-card admin-card-pad"
        style={{ borderLeft: "4px solid var(--border)", marginBottom: "var(--admin-gap-4)" }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
          <span className="admin-label">Overview</span>
          <strong style={{ fontSize: "var(--admin-fs-body)" }}>Sign in to load the fire check and today&apos;s numbers.</strong>
        </div>
      </section>

      <div className="admin-panel-grid" style={{ marginBottom: "var(--admin-gap-4)" }}>
        {KPI_SLOTS.map((slot) => (
          <section key={slot.key} className="admin-card admin-card-pad">
            <div className="admin-label">{slot.label}</div>
            <div style={{ height: 30, width: "55%", background: "var(--panel-2)", borderRadius: 3, margin: "6px 0" }} />
            <div style={{ height: 40, width: "100%", background: "var(--panel-2)", borderRadius: 3 }} />
            <p className="admin-meta" style={{ margin: "8px 0 0" }}>
              Hidden until you sign in.
            </p>
          </section>
        ))}
      </div>

      <PanelGrid>
        {CHART_SLOTS.map((slot) => (
          <section key={slot.title} className="admin-card admin-card-pad">
            <h2 className="admin-section" style={{ marginTop: 0 }}>
              {slot.title}
            </h2>
            <ul aria-hidden style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {[70, 52, 38, 26].map((width) => (
                <li key={width} style={{ height: 12, width: `${width}%`, background: "var(--panel-2)", borderRadius: 3 }} />
              ))}
            </ul>
            <p className="admin-meta" style={{ marginBottom: 0 }}>
              Hidden until you sign in.
            </p>
          </section>
        ))}
      </PanelGrid>
      <SignInModal />
    </>
  );
}

/** The signed-in `now` tab, rendered from one overview read and one target read. */
/** Which source an unread KPI belongs to, so its card can be replaced by that source's banner. */
function kpiSourceGroup(source: string): string {
  return source.startsWith("loop") ? "Loop API · /telemetry" : "Events overview · events";
}

export function NowView({
  overview,
  stats,
  referrals,
}: {
  overview: OverviewPayload;
  stats: ProspectStats;
  referrals?: ReferralMatrixState;
}) {
  // A KPI whose source did not answer is not an empty card: its source gets one banner naming the cards
  // it replaces, and those cards are not drawn. Grouped by source, so three event KPIs are one banner.
  const unreadBySource = new Map<string, { labels: string[]; notes: string[] }>();
  for (const kpi of overview.kpis) {
    if (kpi.value !== null) continue;
    const source = kpiSourceGroup(kpi.source);
    const entry = unreadBySource.get(source) ?? { labels: [], notes: [] };
    entry.labels.push(kpi.label);
    if (kpi.note) entry.notes.push(kpi.note);
    unreadBySource.set(source, entry);
  }
  // The fire banner is a status line, not a second absence banner: a source already named above is not
  // repeated in its reasons. Its other reasons (an incident, a stale surface) still print.
  const fireReasons = overview.fire.reasons.filter((reason) =>
    unreadBySource.has("Loop API · /telemetry") ? !reason.startsWith("the loop API") : true,
  );
  const prospectsMissing = stats.asOf === null;
  const prospectsEmpty = !prospectsMissing && stats.total === 0;
  const charts = [
    { title: CHART_SLOTS[0].title, meaning: CHART_SLOTS[0].meaning, data: stats.byCategory },
    { title: CHART_SLOTS[1].title, meaning: CHART_SLOTS[1].meaning, data: stats.byRegion.slice(0, 10) },
    { title: CHART_SLOTS[2].title, meaning: CHART_SLOTS[2].meaning, data: stats.byMonetise },
    { title: CHART_SLOTS[3].title, meaning: CHART_SLOTS[3].meaning, data: stats.demandBuckets },
    { title: CHART_SLOTS[4].title, meaning: CHART_SLOTS[4].meaning, data: stats.byVerdict },
  ];

  return (
    <>
      {[...unreadBySource.entries()].map(([source, entry]) => (
        <AbsenceBanner
          key={source}
          source={source}
          what={`${entry.labels.join(", ")} ${entry.labels.length === 1 ? "is" : "are"} not measured because this source did not answer${entry.notes.length > 0 ? ` (${entry.notes.join("; ")})` : ""}. ${entry.labels.length === 1 ? "Its card is" : "Their cards are"} not drawn.`}
        />
      ))}

      <FireBanner fire={overview.fire} reasons={fireReasons} />

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "var(--admin-gap-3)" }}>
        <ZeroPills states={overview.zero_states} />
      </div>

      <div className="admin-panel-grid" aria-label="Key measurements">
        {overview.kpis
          .filter((kpi) => kpi.value !== null)
          .map((kpi) => (
            <KpiCard key={kpi.key} kpi={kpi} window={overview.window} />
          ))}
      </div>

      {/* A chart whose source did not answer is not drawn: the absence banner above already names
          that source once. Drawing an empty chart card here would repeat the sentence per chart. */}
      {(overview.decisions.state === "ok" || overview.loop_chart.state === "ok") && (
        <div className="admin-panel-grid" style={{ marginTop: "var(--admin-gap-4)" }}>
          {overview.decisions.state === "ok" && <DecisionsChartCard chart={overview.decisions} />}
          {overview.loop_chart.state === "ok" && <LoopChartCard chart={overview.loop_chart} />}
        </div>
      )}

      <ActionsCard table={overview.actions} />

      <h2 className="admin-section">
        Researched targets{" "}
        <span className="admin-title-note">
          {prospectsMissing ? "not read" : `${stats.total} prospects`}
        </span>
      </h2>

      {prospectsMissing ? (
        <AbsenceBanner
          source="Prospects · prospects table"
          what="The prospects table was not read, so the five target distributions and their counts are not measured."
        />
      ) : prospectsEmpty ? (
        <EmptyTab
          id="now-prospects-empty"
          title="No researched targets"
          meaning="The prospects table answered with no rows, so there is no category, region, monetise, demand or verdict distribution to show."
        />
      ) : (
        <PanelGrid>
          {charts.map((chart) => (
            <Panel
              key={chart.title}
              id={`now-${chart.title}`}
              title={chart.title}
              meaning={chart.meaning}
              source="prospects"
              meta={{ asOf: stats.asOf, window: "all prospects (snapshot; the time control does not apply)", n: stats.total, nLabel: "prospects" }}
            >
              <BarChart title={chart.title} bare data={chart.data} emptyText="no prospect in the table falls in this panel" />
            </Panel>
          ))}
        </PanelGrid>
      )}

      <ReferralMatrix state={referrals ?? EMPTY_REFERRAL_STATE} />
    </>
  );
}

/** The signed-in `now` tab. One overview read and the existing target chart read, together. */
export async function NowTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) {
    return <NowView overview={fixtureOverview()} stats={fixtureProspects()} referrals={fixtureReferralMatrix()} />;
  }
  const [overview, stats, referrals] = await Promise.all([readOverview(window), prospectStats(), loadReferralMatrix()]);
  return <NowView overview={overview} stats={stats} referrals={referrals} />;
}

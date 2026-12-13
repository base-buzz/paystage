import { BarChart } from "@/components/admin/BarChart";
import { SignInModal } from "@/components/admin/SignInModal";
import { Panel } from "@/components/admin/tabs/parts";
import { AreaLine } from "@/components/charts/AreaLine";
import {
  readOverview,
  type Fire,
  type Kpi,
  type OverviewWindow,
  type ZeroState,
} from "@/lib/admin-overview";
import { prospectStats } from "@/lib/prospects-query";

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
  "By dataset type",
  "By state or jurisdiction",
  "Time to monetise",
  "Demand proxy (paying agents / 7d)",
  "Verdict",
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

function FireBanner({ fire }: { fire: Fire }) {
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
        {fire.reasons.length > 0 && (
          <span className="admin-meta" style={{ margin: 0, flex: "1 1 28ch" }}>
            {fire.reasons.join(" · ")}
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
        {kpi.value === null && <span className="visually-hidden">not measured</span>}
        <DeltaBadge delta={kpi.delta_pct} />
      </div>
      {/* Decoration over a number the card already prints: no axes, no tooltip (admin-dashboard-v2 §4). */}
      <AreaLine
        series={[{ name: kpi.label, data: kpi.series.map((value) => value ?? 0) }]}
        categories={kpi.series.map((_, index) => `${index + 1}`)}
        kind="area"
        height={48}
        decorative
        ariaLabel={`${kpi.label} trend`}
      />
      <p style={{ margin: 0, fontSize: "var(--admin-fs-body)" }}>{kpiCopy(kpi.key)}</p>
      <div className="admin-meta" style={{ margin: 0 }}>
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
        <span key={state.key} className="admin-chip" data-zero-state={state.key}>
          {state.label}: {state.caption}
        </span>
      ))}
    </div>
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

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4" style={{ marginBottom: "var(--admin-gap-4)" }}>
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

      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        {CHART_SLOTS.map((title) => (
          <section key={title} className="admin-card admin-card-pad">
            <h2 className="admin-section" style={{ marginTop: 0 }}>
              {title}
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
      </div>
      <SignInModal />
    </>
  );
}

/** The signed-in `now` tab. One overview read and the existing target chart read, together. */
export async function NowTab({ window }: { window: OverviewWindow }) {
  const [overview, stats] = await Promise.all([readOverview(window), prospectStats()]);

  return (
    <>
      <FireBanner fire={overview.fire} />

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "var(--admin-gap-3)" }}>
        <ZeroPills states={overview.zero_states} />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4" aria-label="Key measurements">
        {overview.kpis.map((kpi) => (
          <KpiCard key={kpi.key} kpi={kpi} window={overview.window} />
        ))}
      </div>

      <h2 className="admin-section">
        Researched targets{" "}
        <span className="admin-title-note">
          {stats.asOf === null ? "not read" : `${stats.total} prospects`}
        </span>
      </h2>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        {[
          { title: CHART_SLOTS[0], data: stats.byCategory },
          { title: CHART_SLOTS[1], data: stats.byRegion.slice(0, 10) },
          { title: CHART_SLOTS[2], data: stats.byMonetise },
          { title: CHART_SLOTS[3], data: stats.demandBuckets },
          { title: CHART_SLOTS[4], data: stats.byVerdict },
        ].map((chart) => (
          <Panel
            key={chart.title}
            id={`now-${chart.title}`}
            title={chart.title}
            source="prospects"
            meta={{ asOf: stats.asOf, window: "all prospects (snapshot; the time control does not apply)", n: stats.total, nLabel: "prospects" }}
            absence={stats.asOf === null ? "the prospects table was not read, so this distribution is not measured" : null}
          >
            <BarChart title={chart.title} bare data={chart.data} emptyText="no prospect in the table falls in this panel" />
          </Panel>
        ))}
      </div>
    </>
  );
}

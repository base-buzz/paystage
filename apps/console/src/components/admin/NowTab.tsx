import { BarChart } from "@/components/admin/BarChart";
import { EffortConversionScatter } from "@/components/admin/EffortConversionScatter";
import { ReferralMatrix } from "@/components/admin/ReferralMatrix";
import { SignInModal } from "@/components/admin/SignInModal";
import { AbsenceBanner, EmptyTab, Panel, PanelGrid, ProvenanceSplit, provenanceSplitRows } from "@/components/admin/tabs/parts";
import { AreaLine } from "@/components/charts/AreaLine";
import {
  readOverview,
  type Fire,
  type Kpi,
  type OverviewPayload,
  type OverviewWindow,
  type ZeroState,
} from "@/lib/admin-overview";
import { adminFixtureMode, fixtureEffortConversion, fixtureOverview, fixtureProspects, fixtureReferralMatrix } from "@/lib/admin-fixtures";
import { readEffortConversion, type EffortConversionData } from "@/lib/property-value";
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
/**
 * The effort-vs-conversion scatter as the sixth panel on the `now` tab (#1000).
 *
 * It is added beside the five target distributions, not in place of any of them: those answer
 * "what have we researched", this answers "is the work going to the properties that convert".
 * The card's meta is the joined read's own as-of and window, and an unavailable read says which
 * source is missing instead of drawing an empty plot.
 */
function EffortConversionPanel({ data }: { data: EffortConversionData }) {
  // An absent source is one banner naming the panel it replaces, never an empty plot with axes.
  // The two reads are grouped into one banner: the tab already names each source once, and a second
  // copy of the loop API sentence is exactly the repetition the absence rule exists to stop.
  if (data.state === "unavailable") {
    return (
      <AbsenceBanner
        source="Effort vs conversion"
        what={`Not drawn, because ${data.missing.map((entry) => entry.reason).join("; ")}. No point is invented for a property whose value was not read.`}
      />
    );
  }
  return (
    <Panel
      id="now-effort-conversion"
      title="Effort vs conversion"
      meaning="Each property as one point: rows closed in the last 30 days against its recorded conversions. Up and to the right is a property that is both worked on and converting."
      source="loop API closed_30d + Supabase events (conversion)"
      meta={{
        asOf: data.rowsAsOf,
        window: `30d effort · ${data.conversionsWindow} conversions`,
        n: data.points.length,
        nLabel: "properties",
      }}
    >
      <EffortConversionScatter data={data} />
    </Panel>
  );
}

/** Which source an unread KPI belongs to, so its card can be replaced by that source's banner. */
function kpiSourceGroup(source: string): string {
  return source.startsWith("loop") ? "Loop API · /telemetry" : "Events overview · events";
}

export function NowView({
  overview,
  stats,
  referrals,
  effort,
}: {
  overview: OverviewPayload;
  stats: ProspectStats;
  referrals?: ReferralMatrixState;
  /** The scatter's joined read; it is the sixth panel, so every caller supplies it. */
  effort: EffortConversionData;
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

      <div style={{ marginTop: "var(--admin-gap-4)" }}>
        <EffortConversionPanel data={effort} />
      </div>

      <ReferralMatrix state={referrals ?? EMPTY_REFERRAL_STATE} />
    </>
  );
}

/** The signed-in `now` tab. One overview read and the existing target chart read, together. */
export async function NowTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) {
    return (
      <NowView
        overview={fixtureOverview()}
        stats={fixtureProspects()}
        referrals={fixtureReferralMatrix()}
        effort={fixtureEffortConversion()}
      />
    );
  }
  const [overview, stats, referrals] = await Promise.all([readOverview(window), prospectStats(), loadReferralMatrix()]);
  const effort = await readEffortConversion();
  return <NowView overview={overview} stats={stats} referrals={referrals} effort={effort} />;
}

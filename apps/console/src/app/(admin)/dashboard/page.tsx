import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../../landing.css";
import { BarChart } from "@/components/admin/BarChart";
import { SignInModal } from "@/components/admin/SignInModal";
import { AreaLine } from "@/components/charts/AreaLine";
import {
  OVERVIEW_WINDOWS,
  parseWindow,
  readOverview,
  type Fire,
  type Kpi,
  type OverviewWindow,
  type ZeroState,
} from "@/lib/admin-overview";
import { prospectStats } from "@/lib/prospects-query";
import { authorizeSiftRequest } from "@/lib/sift-auth";

/**
 * The dashboard entry point, and the operator's first ninety seconds (operator, 2026-12-12).
 *
 * The page opens with the question that decides the day — **is anything on fire** — then the four numbers
 * from plan §3, then the researched-target charts that were already here. The five BarCharts stay; the
 * new sections sit above them rather than replacing a chart that still works.
 *
 * It lives at `/dashboard` rather than a route-group `/` because a group cannot own a path: `app/page.tsx`
 * is the public landing page, so `(admin)/page.tsx` was dead code and `admin.paystage.xyz/` was quietly
 * serving the marketing page for the whole of 2026-12-11. The middleware rewrites the admin host's `/`
 * to this route, so the URL stays `/` and the file has a real address.
 *
 * One URL, one page. Signed in it draws the overview and the charts. Signed out it draws **the same frame
 * with empty panels and a sign-in dialog over it** — `readOverview()` is not called at all until the
 * session exists: no query, no numbers in the HTML, nothing to read out of the page source.
 */
export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

async function sessionOk(): Promise<boolean> {
  const h = await headers();
  const jar = await cookies();
  const auth = await authorizeSiftRequest(
    new Request("https://admin.local/", { headers: { cookie: jar.toString(), host: h.get("host") ?? "" } }),
  );
  return auth.ok;
}

/** The chart grid's shape, so the signed-out frame is the same page and not a different one. */
const CHART_SLOTS = [
  "By dataset type",
  "By state or jurisdiction",
  "Time to monetise",
  "Demand proxy (paying agents / 7d)",
  "Verdict",
] as const;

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

/** Preserve every other query parameter; the window is one control on a page that may grow others. */
function hrefForWindow(next: OverviewWindow, params: SearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "window" || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else query.append(key, value);
  }
  query.set("window", next);
  return `?${query.toString()}`;
}

function WindowSwitcher({ current, params }: { current: OverviewWindow; params: SearchParams }) {
  return (
    <nav aria-label="Time window" className="admin-chips" style={{ margin: 0 }}>
      {OVERVIEW_WINDOWS.map((window) => (
        <Link
          key={window}
          href={hrefForWindow(window, params)}
          className="admin-chip"
          aria-current={window === current ? "page" : undefined}
          style={window === current ? { borderColor: "var(--admin-ring)", color: "var(--text)" } : undefined}
        >
          {window}
        </Link>
      ))}
    </nav>
  );
}

function FireBanner({ fire, window, params }: { fire: Fire; window: OverviewWindow; params: SearchParams }) {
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
        <span style={{ marginLeft: "auto" }}>
          <WindowSwitcher current={window} params={params} />
        </span>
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
    <article className="admin-card admin-card-pad" data-kpi={kpi.key} style={{ display: "grid", gap: "var(--admin-gap-2)" }}>
      <div className="admin-label">{kpi.label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-2)", flexWrap: "wrap" }}>
        <strong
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
      <AreaLine
        series={[{ name: kpi.label, data: kpi.series }]}
        categories={kpi.series.map((_, index) => String(index + 1))}
        kind="line"
        height={40}
        decorative
      />
      <div className="admin-meta" style={{ margin: 0 }}>
        {kpi.source} · {window} · computed {formatComputedAt(kpi.computed_at)}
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

function Heading({ note }: { note: string }) {
  return (
    <div>
      <h1 className="admin-title">
        Dashboard <span className="admin-title-note">{note}</span>
      </h1>
      <p className="admin-lead">
        What is on fire, what moved, and the researched targets behind it. <Link href="/prospects">Open the table</Link>.
      </p>
    </div>
  );
}

function SignedOutFrame({ window, params }: { window: OverviewWindow; params: SearchParams }) {
  return (
    <>
      <main>
        <section
          className="admin-card admin-card-pad"
          style={{ borderLeft: "4px solid var(--border)", marginBottom: "var(--admin-gap-4)" }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
            <span className="admin-label">Overview</span>
            <strong style={{ fontSize: "var(--admin-fs-body)" }}>Sign in to load the fire check and today&apos;s numbers.</strong>
            <span style={{ marginLeft: "auto" }}>
              <WindowSwitcher current={window} params={params} />
            </span>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4" style={{ marginBottom: "var(--admin-gap-4)" }}>
          {[0, 1, 2, 3].map((slot) => (
            <section key={slot} className="admin-card admin-card-pad">
              <div className="admin-label">KPI</div>
              <div style={{ height: 30, width: "55%", background: "var(--panel-2)", borderRadius: 3, margin: "6px 0" }} />
              <div style={{ height: 40, width: "100%", background: "var(--panel-2)", borderRadius: 3 }} />
              <p className="admin-meta" style={{ margin: "8px 0 0" }}>
                Hidden until you sign in.
              </p>
            </section>
          ))}
        </div>

        <Heading note="sign in to load" />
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
      </main>
      <SignInModal />
    </>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const requested = typeof params.window === "string" ? params.window : null;
  const window = parseWindow(requested);
  const signedIn = await sessionOk();

  if (!signedIn) return <SignedOutFrame window={window} params={params} />;

  // One overview read and the existing target chart read, together. Neither is called while signed out.
  const [overview, stats] = await Promise.all([readOverview(window), prospectStats()]);

  return (
    <main>
      <FireBanner fire={overview.fire} window={overview.window} params={params} />

      <div
        style={{
          display: "flex",
          gap: "var(--admin-gap-3)",
          alignItems: "flex-start",
          justifyContent: "space-between",
          flexWrap: "wrap",
          marginBottom: "var(--admin-gap-4)",
        }}
      >
        <Heading note={`${stats.total} prospects`} />
        <ZeroPills states={overview.zero_states} />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4" aria-label="Key measurements">
        {overview.kpis.map((kpi) => (
          <KpiCard key={kpi.key} kpi={kpi} window={overview.window} />
        ))}
      </div>

      <h2 className="admin-section">Researched targets</h2>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        <BarChart title={CHART_SLOTS[0]} data={stats.byCategory} />
        <BarChart title={CHART_SLOTS[1]} data={stats.byRegion.slice(0, 10)} />
        <BarChart title={CHART_SLOTS[2]} data={stats.byMonetise} />
        <BarChart title={CHART_SLOTS[3]} data={stats.demandBuckets} />
        <BarChart title={CHART_SLOTS[4]} data={stats.byVerdict} />
      </div>
    </main>
  );
}

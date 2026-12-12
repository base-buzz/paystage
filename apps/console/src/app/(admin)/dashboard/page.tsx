import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../../landing.css";
import { BarChart } from "@/components/admin/BarChart";
import { SignInModal } from "@/components/admin/SignInModal";
import { prospectStats } from "@/lib/prospects-query";
import { authorizeSiftRequest } from "@/lib/sift-auth";

/**
 * The dashboard entry point, and the charts are the root (operator, 2026-12-12).
 *
 * It lives at `/dashboard` rather than a route-group `/` because a group cannot own a path: `app/page.tsx` is the public landing page, so
 * `(admin)/page.tsx` was dead code and `admin.paystage.xyz/` was quietly serving the marketing page for the whole of 2026-12-11. The middleware
 * now rewrites the admin host's `/` to this route, so the URL stays `/` and the file has a real address.
 *
 * One URL, one page. Signed in it draws the chart grid. Signed out it draws **the same frame with empty charts and a sign-in dialog over it** —
 * not a bare door, because a door makes the dashboard look like a login screen, and not the data behind glass, because a blurred chart is still
 * a chart. `prospectStats()` is not called at all until the session exists: no query, no numbers in the HTML, nothing to read out of the page
 * source.
 */
export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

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

function Heading({ note }: { note: string }) {
  return (
    <>
      <h1 className="admin-title">
        Dashboard <span className="admin-title-note">{note}</span>
      </h1>
      <p className="admin-lead">
        The researched targets, by what they hold and how hard it is to reach. <Link href="/prospects">Open the table</Link>.
      </p>
    </>
  );
}

export default async function DashboardPage() {
  const signedIn = await sessionOk();

  /**
   * Signed out: the same frame, empty charts, the dialog. The placeholder bars are `aria-hidden` and the caption says why they are empty, so the
   * page never claims a number it did not read.
   */
  if (!signedIn) {
    return (
      <>
        <main>
          <Heading note="sign in to load" />
          <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
            {CHART_SLOTS.map((title) => (
              <section key={title} className="admin-card admin-card-pad">
                <h2 className="admin-section" style={{ marginTop: 0 }}>{title}</h2>
                <ul aria-hidden style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                  {[70, 52, 38, 26].map((width) => (
                    <li key={width} style={{ height: 12, width: `${width}%`, background: "var(--panel-2)", borderRadius: 3 }} />
                  ))}
                </ul>
                <p className="admin-meta" style={{ marginBottom: 0 }}>Hidden until you sign in.</p>
              </section>
            ))}
          </div>
        </main>
        <SignInModal />
      </>
    );
  }

  const stats = await prospectStats();
  return (
    <main>
      <Heading note={`${stats.total} prospects`} />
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

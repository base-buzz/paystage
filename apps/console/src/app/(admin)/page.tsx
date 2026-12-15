import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../landing.css";
import { BarChart } from "@/components/admin/BarChart";
import { prospectStats } from "@/lib/prospects-query";
import { authorizeSiftRequest } from "@/lib/sift-auth";

/**
 * The dashboard entry point.
 *
 * Two states, one URL. Signed out it is the door — a sentence and a button, because a 401 for the page a person just asked for is a worse
 * first impression than a sign-in. Signed in it is the overview: what is in the prospects table before the operator scrolls it, which is the
 * question a dashboard exists to answer in one glance.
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

export default async function DashboardPage() {
  if (!(await sessionOk())) {
    return (
      <main style={{ maxWidth: 480 }}>
        <h1 className="admin-title">Operator dashboard</h1>
        <p className="admin-lead">Sign in with the wallet on the operator allowlist. The session lasts seven days on this host.</p>
        <Link href="/signin" className="admin-button" style={{ display: "inline-block", textDecoration: "none" }}>
          Connect wallet and sign in
        </Link>
      </main>
    );
  }

  const stats = await prospectStats();
  return (
    <main>
      <h1 className="admin-title">
        Dashboard <span className="admin-title-note">{stats.total} prospects</span>
      </h1>
      <p className="admin-lead">
        The researched targets, by what they hold and how hard it is to reach. <Link href="/prospects">Open the table</Link>.
      </p>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        <BarChart title="By dataset type" data={stats.byCategory} meta={`${stats.total} prospects · current read`} />
        <BarChart title="By state or jurisdiction" data={stats.byRegion.slice(0, 10)} meta={`${stats.total} prospects · top 10 · current read`} />
        <BarChart title="Time to monetise" data={stats.byMonetise} meta={`${stats.total} prospects · current read`} />
        <BarChart title="Demand proxy (paying agents / 7d)" data={stats.demandBuckets} meta={`${stats.total} prospects · current read`} />
        <BarChart title="Verdict" data={stats.byVerdict} meta={`${stats.total} prospects · current read`} />
      </div>
    </main>
  );
}

import type { Metadata } from "next";

import "../../landing.css";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * `/improvements` — the loop's own improvement programme, so the operator can see it without asking.
 *
 * The rows are the RSI milestones (`loop.milestones`, local Postgres is the authority) mirrored read-only into
 * Supabase `public.admin_improvements` by `bin/improvements-publish.mjs`. One line per improvement: state, what
 * done means and the measure it is judged by. Every state is named — an unconfigured deployment or a missing
 * service key says so instead of rendering an empty table that reads as "nothing done".
 *
 * Read-only: this page never writes and never invents a status. The schedule that works the milestones updates
 * the local table; the publish job copies it here; this page renders what the mirror holds.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Improvements",
  description: "The loop RSI milestone programme: state, target and measure.",
  robots: { index: false, follow: false, nocache: true },
};

interface ImprovementRow {
  slug: string;
  phase: string | null;
  title: string;
  short: string | null;
  status: string;
  target: string | null;
  metric: string | null;
  order_no: number;
  updated_at: string;
}

const NZ_TIME = new Intl.DateTimeFormat("en-NZ", {
  timeZone: "Pacific/Auckland",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const STATUS_LABEL: Record<string, string> = {
  done: "done",
  doing: "in progress",
  todo: "queued",
  blocked: "blocked",
};

function statusOf(row: ImprovementRow): string {
  return STATUS_LABEL[row.status] ?? row.status;
}

export default async function ImprovementsPage() {
  const result = await selectRowsStrict<ImprovementRow>(
    "admin_improvements",
    "select=slug,phase,title,short,status,target,metric,order_no,updated_at&order=order_no.asc",
  );

  const rows = result.ok ? result.rows : [];
  const done = rows.filter((r) => r.status === "done").length;
  const next = rows.find((r) => r.status !== "done");
  const notLoaded =
    result.ok
      ? null
      : result.reason === "not_configured"
        ? "the Supabase URL is not set on this deployment"
        : result.reason === "no_service_key"
          ? "SUPABASE_SERVICE_ROLE_KEY is not set on this deployment"
          : result.reason === "forbidden"
            ? `the admin_improvements table refused the read (HTTP ${result.status ?? "?"}) — has docs/proposals/admin-improvements.sql been applied?`
            : `the admin_improvements table could not be reached (HTTP ${result.status ?? "?"})`;

  return (
    <main>
      <h1 className="admin-title">
        Improvements <span className="admin-title-note">RSI milestones</span>
      </h1>
      <p className="admin-lead">
        The loop&apos;s own improvement programme. Local Postgres is the authority; this page reads the read-only
        mirror the milestone job publishes. Status is only <strong>done</strong> when the milestone&apos;s check
        passed.
      </p>

      {rows.length > 0 ? (
        <p className="admin-meta">
          {done} of {rows.length} done
          {next ? ` · next ${next.slug} — ${next.short ?? next.title}` : " · the programme is complete"}
        </p>
      ) : null}
      {notLoaded ? <p className="admin-meta">Not loaded: {notLoaded}.</p> : null}

      {result.ok && rows.length === 0 ? (
        <p className="admin-meta">The mirror is empty — no improvement has been published yet.</p>
      ) : null}

      {rows.length > 0 ? (
        <section className="admin-card" style={{ overflowX: "auto" }}>
          <table className="admin-table" data-mobile-card>
            <caption className="visually-hidden">
              The RSI milestones: what each improves, its state, what done means and the measure it is judged by
            </caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Improvement</th>
                <th scope="col">State</th>
                <th scope="col">Done means</th>
                <th scope="col">Judged by</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.slug} data-improvement={row.slug} data-status={row.status}>
                  <td data-label="#">
                    <strong>{row.slug}</strong>
                  </td>
                  <td data-label="Improvement" style={{ maxWidth: "44ch" }}>
                    <strong>{row.short ?? row.slug}</strong>
                    <div className="lp-note" style={{ margin: 0 }}>
                      {row.title}
                    </div>
                  </td>
                  <td data-label="State">{statusOf(row)}</td>
                  <td data-label="Done means" style={{ maxWidth: "44ch" }}>
                    {row.target ?? "—"}
                  </td>
                  <td data-label="Judged by" style={{ maxWidth: "40ch" }}>
                    {row.metric ?? "—"}
                    <div className="lp-note" style={{ margin: 0 }}>
                      updated {row.updated_at ? NZ_TIME.format(new Date(row.updated_at)) + " NZ" : "unknown"}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </main>
  );
}

import type { Metadata } from "next";

import "../../landing.css";
import { ManifestTable, type ManifestRow } from "@/components/manifest-table";
import { seedsQuery, type Seed } from "@/lib/seeds";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * `/manifest` — the seed manifest as a page, read from Supabase on every request.
 *
 * **Not a JSON import.** The plan's rule is that a page rendering rows from a table reads the table, so
 * adding a seed through `POST /api/seeds` needs no deploy: the next request shows it.
 *
 * **Private by intent, no auth here.** The page moved to `admin.paystage.xyz` in #1068 and is served behind
 * the existing SIWE session and allowlist; `paystage.xyz` answers 404 for `/manifest*` rather than 401, so the
 * marketing host does not announce it. This page deliberately does not add its own gate — one gate on every
 * dev page is the plan, and a second mechanism would leave a page that is private only where someone
 * remembered. **The GET at `/api/seeds` is the publishable half and may be opened deliberately when the list
 * is worth showing.**
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Manifest",
  description: "The research seeds — the questions the queue is topped up from, with what settles each one.",
  robots: { index: false, follow: false, nocache: true },
};

const REASON: Record<string, string> = {
  not_configured: "Supabase is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is missing).",
  no_service_key:
    "the Supabase service key is missing, so the seed table cannot be read with the identity this page needs.",
  forbidden: "the seed table refused the read (401/403) — the row-level policy or the key is wrong.",
  unreachable: "the Supabase project could not be reached or returned an error.",
};

export default async function ManifestPage() {
  const result = await selectRowsStrict<Seed>("research_seeds", seedsQuery({}));

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <h1 className="admin-title">Manifest</h1>
        <p className="admin-lead lp-lead">
          The questions a research run can answer, each with the lever it pulls, what would settle it, and the backlog rows it produced.
          Sourced from <code>research_seeds</code> at request time, not from a committed export.
        </p>
        <p className="lp-note">
          Read-only here. New seeds go in through <code>POST /api/seeds</code> with <code>x-manifest-key</code>, so an idea can be
          captured from a phone without a checkout. <strong>This page is private by intent</strong> — it is served on{" "}
          <code>admin.paystage.xyz</code> behind the operator session, and <code>paystage.xyz/manifest</code> answers 404; the
          endpoint beneath it is the half that may be published later.
        </p>
      </div>

      {result.ok ? (
        <>
          <p className="lp-note">
            {result.rows.length} seed{result.rows.length === 1 ? "" : "s"} ·{" "}
            {result.rows.filter((seed) => seed.status === "open").length} open ·{" "}
            {result.rows.filter((seed) => seed.status === "promoted").length} promoted
          </p>
          {/*
            A read that succeeded with zero rows is labelled as a read result in the table body, so an empty
            table never stands in for a failed one. The failure branch below is separate on purpose.
          */}
          <ManifestTable rows={result.rows as ManifestRow[]} />
        </>
      ) : (
        <div className="lp-note" role="alert" data-manifest-error={result.reason}>
          <strong>The seed table could not be read.</strong> {REASON[result.reason] ?? result.reason}
          {result.status ? ` (HTTP ${result.status})` : ""} This is a database failure, <strong>not an empty manifest</strong> — do not
          read it as “no seeds”.
        </div>
      )}
    </main>
  );
}

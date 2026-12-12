import type { Metadata } from "next";

import "../../landing.css";
import { CostsTable } from "@/components/admin/CostsTable";
import { readCosts } from "@/lib/sift-costs";

/**
 * `sift402.com/costs` — usage against the free-tier limits (#668).
 *
 * The page's job is to be useful when it cannot measure. A missing usage credential renders
 * `unknown` and names the missing variable; it never renders a cached, derived or estimated number
 * in a measured-looking slot. Every limit is printed with the plan name, the value and the page/date
 * it was read from, so a reader can tell a measured figure from a remembered one.
 *
 * No billing surface, no upgrade link, no plan change. Free tiers only.
 *
 * The frame is the guide's (admin table guide §1): `admin-title` + `admin-title-note` + one-sentence
 * `admin-lead`, then the two tables. Spacing comes from the admin tokens, not inline margins.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Sift — Costs",
  description: "Private free-tier usage for the Sift operator.",
  robots: { index: false, follow: false, nocache: true },
};

export default async function CostsPage() {
  const report = await readCosts();
  const unknown = [report.supabase, report.r2].filter((section) => section.state !== "measured");

  return (
    <main>
      <h1 className="admin-title">
        Costs <span className="admin-title-note">{unknown.length === 0 ? "all measured" : `${unknown.length} unknown`}</span>
      </h1>
      <p className="admin-lead">
        Supabase and Cloudflare R2 usage against their free-tier limits, read from the provider or named as unknown.
      </p>
      <p className="admin-meta">
        Read {report.readAt.slice(0, 16).replace("T", " ")} UTC. A figure is either measured or the word <code>unknown</code>{" "}
        with the missing credential named — this page does not estimate, cache or borrow a number. Free tiers only: there
        is no billing page, no upgrade path and no plan change on this surface.
      </p>
      <nav aria-label="Sift pages" className="admin-meta">
        <a href="/prospects">Prospects</a> · <a href="/costs">Costs</a>
      </nav>

      {unknown.length > 0 ? (
        <div className="admin-meta" role="alert" data-sift-costs-unknown={unknown.map((section) => section.provider).join(",")}>
          <strong>{unknown.length} provider{unknown.length === 1 ? " is" : "s are"} unknown.</strong> The page says which
          credential is missing below; it does not substitute a number. An unknown here is a deployment fact, not a
          zero-usage reading.
        </div>
      ) : null}

      <CostsTable section={report.supabase} />
      <CostsTable section={report.r2} />

      <p className="admin-meta">
        The limit sentences are third-party facts and were read on {report.supabase.readOn} from the two pages linked above.
        If either provider changes its free tier, this page is the first thing that should change — a correct
        implementation of a stale limit is still wrong.
      </p>
    </main>
  );
}

import type { Metadata } from "next";

import "../../landing.css";
import { ProspectsTable } from "@/components/admin/ProspectsTable";
import { countProspects } from "@/lib/prospects-query";

/**
 * Prospects — the 106 researched targets.
 *
 * The header is two lines and the table starts immediately: the page is a tool, not a brochure. Search, filters and sorting live in the
 * client table (it scrolls, so a full page reload would lose the position), and every filter writes the URL so a view can be shared.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function ProspectsPage() {
  const total = await countProspects();
  return (
    <main>
      <h1 className="admin-title">
        Prospects <span className="admin-title-note">{total} sources, no API</span>
      </h1>
      <p className="admin-lead">
        Public sources worth reaching — targets, not customers.
      </p>
      {/*
        The dollar column is deliberately absent. The only formula the data supports is category × a shared price, which produces three
        distinct values across 46 rows and ties every Texas property-tax row with every California registry row — a category sort with a
        dollar sign. An empty column that says why is worth more than a full column that ties.
      */}
      <p className="admin-meta">
        Potential revenue is not estimated: no buyer count exists to multiply. The requests column is unserved demand — requests, not callers — and
        the chase rule on each host is printed rather than guessed.
      </p>
      <ProspectsTable />
    </main>
  );
}

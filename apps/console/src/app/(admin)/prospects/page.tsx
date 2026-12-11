import type { Metadata } from "next";

import "../../../landing.css";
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
      <p className="admin-lead">Public sources worth reaching — targets, not customers.</p>
      <ProspectsTable />
    </main>
  );
}

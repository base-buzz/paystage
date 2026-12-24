import type { Metadata } from "next";

import "../../landing.css";
import { AdminTable, Cell, TextCell } from "@/components/admin/tabs/parts";
import distribution from "@/lib/distribution.json";

/**
 * `/distribution` — where our properties are published and where we have asked to be listed.
 *
 * The operator asked (2026-12-20) for one admin page showing the sitemap state of every property and the acceptance
 * status of each directory submission. The data is the committed `lib/distribution.json` presence ledger — checked
 * facts only: "submitted" means a PR or form is open, never that it was accepted. No probe runs at request time.
 */
export const metadata: Metadata = {
  title: "Distribution",
  robots: { index: false, follow: false },
};
export const dynamic = "force-static";

interface PropertyRow {
  host: string;
  sitemap: string | null;
  urls: number | null;
  robotsSitemap: string | null;
  searchConsole: string;
  checkedOn: string;
  note?: string;
}

interface DirectoryRow {
  name: string;
  url: string;
  kind: string;
  submittedOn: string | null;
  status: string;
  detail: string;
}

const ledger = distribution as unknown as {
  schema: string;
  updatedAt: string;
  note: string;
  properties: PropertyRow[];
  directories: DirectoryRow[];
};

export default function DistributionPage() {
  const submitted = ledger.directories.filter((row) => row.status === "submitted").length;
  return (
    <main>
      <h1 className="admin-title">
        Distribution <span className="admin-title-note">updated {ledger.updatedAt.slice(0, 10)}</span>
      </h1>
      <p className="admin-lead">
        Where our properties are published and where we have asked to be listed: every property&apos;s sitemap and
        Search Console state, then each directory submission and its acceptance status. {submitted} submissions are
        open. A row says <code>submitted</code> when the PR or form is open, never that it was accepted.
      </p>
      <p className="admin-meta">{ledger.note}</p>

      <h2 className="admin-section">Properties · sitemaps</h2>
      <AdminTable head={["Property", "Sitemap", "URLs", "Robots sitemap", "Search Console", "Checked"]} numeric={["URLs"]}>
        {ledger.properties.map((row) => (
          <tr key={row.host} data-distribution-property={row.host}>
            <TextCell label="Property" value={row.host} mono />
            <Cell label="Sitemap">
              {row.sitemap ? (
                <a href={row.sitemap} target="_blank" rel="noopener noreferrer">
                  {row.sitemap.replace(/^https:\/\//, "")}
                </a>
              ) : (
                <span className="admin-meta">{row.note ?? "not available"}</span>
              )}
            </Cell>
            <TextCell label="URLs" value={row.urls === null ? "—" : String(row.urls)} num />
            <TextCell label="Robots sitemap" value={row.robotsSitemap ? row.robotsSitemap.replace(/^https:\/\//, "") : "—"} mono />
            <TextCell label="Search Console" value={row.searchConsole} />
            <TextCell label="Checked" value={row.checkedOn} />
          </tr>
        ))}
      </AdminTable>

      <h2 className="admin-section">Directories · submission status</h2>
      <AdminTable head={["Directory", "Kind", "Submitted", "Status", "Detail"]}>
        {ledger.directories.map((row) => (
          <tr key={row.name} data-distribution-directory={row.name}>
            <Cell label="Directory">
              <a href={row.url} target="_blank" rel="noopener noreferrer">
                {row.name}
              </a>
            </Cell>
            <TextCell label="Kind" value={row.kind} />
            <TextCell label="Submitted" value={row.submittedOn ?? "—"} />
            <TextCell label="Status" value={row.status} />
            <TextCell label="Detail" value={row.detail} />
          </tr>
        ))}
      </AdminTable>

      <p className="admin-meta">
        Edited by hand from the submissions log when a PR or form is opened or answered. Searches, AI-answer mentions
        and crawler reads are not measured yet — this page shows only what is committed and checked.
      </p>
    </main>
  );
}

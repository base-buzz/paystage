import type { Metadata } from "next";
import "../landing.css";

import {
  LISTING_HEALTH,
  inventoryKeys,
  statusCounts,
  statusText,
  validateListingHealth,
  type ListingDefect,
} from "@/lib/listing-health";

export const metadata: Metadata = {
  title: "Listing health",
  description:
    "Every registry surface PayStage claims, with the status a committed listing audit last recorded and the date it was read: listed, mismatch, absent or not read, with the evidence behind each row.",
};

/**
 * `/listing-health` (#982).
 *
 * The page exists because a directory can quietly describe an older package, and a surface we never
 * submitted can 404 for months while every dashboard stays green. It renders a committed artefact —
 * `src/lib/listing-health.json`, whose statuses come from #953's field-by-field audit — rather than
 * querying the network at request time. That choice is the point: a page that probes live would be a
 * different claim every load, and an outage in a third-party directory would look like an outage here.
 *
 * The two rules a reader is entitled to see stated:
 *   - `absent` needs a quoted 404/sitemap result; `not read` is the honest default for a surface no
 *     committed read has touched;
 *   - the date is the audit's read date, never the build date, and for a `not read` row it records only
 *     that the absence of a read was confirmed.
 */
export default function ListingHealthPage() {
  const doc = LISTING_HEALTH;
  const issues = validateListingHealth(doc);
  const counts = statusCounts(doc.surfaces);
  const keys = inventoryKeys(doc);
  const defect = (id: string): ListingDefect | undefined => doc.defects.find((d) => d.id === id);
  const argsDefect = defect("mcp-so-args");
  const absentDefect = defect("mcp-directory-absent");
  const inventoryDefect = defect("distribution-missing-mcp-directory");
  const missingFromInventory = doc.surfaces.filter((row) => !row.inInventory);

  return (
    <main className="lp-wrap lp-prose">
      <h1>Listing health</h1>
      <p className="lp-lead">
        Every registry and directory where we claim PayStage is listed, with the status the last committed listing audit
        recorded and the date it was read. The status is one of exactly four: <code>listed</code>,{" "}
        <code>mismatch</code>, <code>absent</code> or <code>not read</code>. A row with no read is shown as{" "}
        <code>not read — &lt;why&gt;</code>, not as absent.
      </p>

      <p>
        <strong>{doc.surfaces.length} surfaces</strong> are rendered: {counts.listed} listed, {counts.mismatch} mismatch,{" "}
        {counts.absent} absent and {counts["not read"]} not read. The surface list is the distribution inventory&apos;s
        keys (read {doc.inventory.readOn}; {keys.length} keys in the committed snapshot) plus{" "}
        {missingFromInventory.length === 1 ? "one surface" : `${missingFromInventory.length} surfaces`} the inventory is
        missing: {missingFromInventory.map((row) => row.surface).join(", ") || "none"}. Each extra row says why it is
        extra, so a surface cannot appear here without either an inventory key or a stated gap behind it.
      </p>

      {issues.length > 0 ? (
        <div className="lp-note">
          <p>
            <strong>This record is invalid and the table is withheld.</strong> {issues.length} issue
            {issues.length === 1 ? "" : "s"} came back from <code>validateListingHealth()</code>; a listing-health
            claim that cannot satisfy its own rules is not printed as if it could.
          </p>
          <ul>
            {issues.map((issue) => (
              <li key={`${issue.code}:${issue.surface ?? "document"}`}>
                <code>{issue.code}</code> — {issue.message}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <table>
          <caption>
            Source: <code>{doc.audit.source}</code> (commit <code>{doc.audit.commit}</code>), read on{" "}
            <strong>{doc.audit.readOn}</strong>. The date column is the audit&apos;s read date, not the date this page
            was built. For a <code>not read</code> row the date records when the absence of a read was confirmed; it is
            not a listing read.
          </caption>
          <thead>
            <tr>
              <th scope="col">Surface</th>
              <th scope="col">Status</th>
              <th scope="col">Last verified</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {doc.surfaces.map((row) => (
              <tr key={row.surface}>
                <td>
                  <a href={row.url} rel="noopener noreferrer">
                    {row.surface}
                  </a>
                  {!row.inInventory ? (
                    <>
                      {" "}
                      <span className="lp-note">(not in the inventory — see below)</span>
                    </>
                  ) : null}
                </td>
                <td>
                  <strong>{statusText(row)}</strong>
                </td>
                <td>
                  {row.lastVerified}
                  {row.status === "not read" ? <span className="lp-note"> · status recorded only</span> : null}
                </td>
                <td>{row.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Known defects</h2>
      <ul>
        {argsDefect ? (
          <li>
            <strong>mcp.so args mismatch.</strong> The listing publishes <code>{argsDefect.listing}</code>; the package
            documents <code>{argsDefect.expected}</code>. {argsDefect.evidence}
          </li>
        ) : null}
        {absentDefect ? (
          <li>
            <strong>mcp.directory absent.</strong> {absentDefect.evidence} There is no listing to edit — this is a
            submission gap, not a stale field.
          </li>
        ) : null}
        {inventoryDefect ? (
          <li>
            <strong>The distribution inventory has no mcp.directory surface.</strong> {inventoryDefect.evidence} The keys
            it does have: <code>{keys.join(" · ")}</code>. That missing key is why no check noticed the 404; the page
            reports the gap rather than quietly adding a row with no provenance.
          </li>
        ) : null}
      </ul>

      <h2>What this page does and does not claim</h2>
      <p>
        <strong>It does claim</strong> that the status and date on each row are exactly what the committed audit artefact
        records, and that no row is marked <code>absent</code> without a quoted 404 or sitemap result. Refreshing a
        status means refreshing the artefact and its audit — not editing this page.
      </p>
      <p>
        <strong>It does not claim</strong> that an unrendered read is current: {counts["not read"]} rows here are{" "}
        <code>not read</code>, because #953 read only mcp.so and mcp.directory on {doc.audit.readOn}. The inventory&apos;s
        2026-11-29 states are recorded in the artefact for comparison and are deliberately not republished as statuses.
        The page also does not probe the network at request time; a third-party directory&apos;s outage would otherwise
        masquerade as a PayStage defect.
      </p>
    </main>
  );
}

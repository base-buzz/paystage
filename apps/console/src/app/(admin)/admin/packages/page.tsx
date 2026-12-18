import type { Metadata } from "next";

import "../../../landing.css";
import {
  NPM_CI_FLOOR_MEASURED_ON,
  NPM_CI_FLOOR_PER_WEEK,
  NPM_CI_FLOOR_SOURCE,
  PUBLISHED_PACKAGES,
  formatEarliestCall,
  type PackageCallRow,
} from "@/lib/packages";
import {
  packagesFixturesEnabled,
  readNpmDownloads,
  readPackageCalls,
  type NpmDownload,
} from "@/lib/package-calls";

/**
 * `/admin/packages` — the earliest real external call per package (#1113).
 *
 * The page answers one question npm cannot: **is anyone calling the package, and when did that start?**
 * A download is not a call; an install that never calls is invisible here. The five columns are the
 * event, not the download count, and the npm number sits beside them with its floor named.
 *
 * A package with no external call reads `never` in words. A *failed read* reads `unknown` instead, because
 * "nobody called" and "we could not look" are different facts and an empty table cannot tell them apart.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Packages",
  robots: { index: false, follow: false, nocache: true },
};

function VersionList({ row, readable }: { row: PackageCallRow; readable: boolean }) {
  if (!readable) return <>unknown</>;
  if (row.callsByVersion.length === 0) return <>no external calls</>;
  // One per line: a long version list crowded a single cell and pushed against the next column.
  return (
    <>
      {row.callsByVersion.map((v) => (
        <div key={v.label}>
          {v.label} × {v.count.toLocaleString("en-US")}
        </div>
      ))}
    </>
  );
}

function RefusalList({ row, readable }: { row: PackageCallRow; readable: boolean }) {
  if (!readable) return <>unknown</>;
  if (row.refusalsByReason.length === 0) return <>none</>;
  return (
    <>
      {row.refusalsByReason.map((r) => (
        <div key={r.label}>
          {r.label} × {r.count.toLocaleString("en-US")}
        </div>
      ))}
    </>
  );
}

/** The timestamp under "earliest"; when it predates the window, say so, or it reads as a contradiction. */
function earliestNote(row: PackageCallRow, readable: boolean): string | null {
  if (!readable || !row.earliestExternalCall) return null;
  const stamp = `${row.earliestExternalCall.replace("T", " ").slice(0, 16)} UTC`;
  return row.externalCalls7d === 0 ? `${stamp} · before this 7-day window` : stamp;
}

function npmCell(download: NpmDownload | undefined): { main: string; note: string | null; floor: string | null } {
  if (!download) return { main: "unknown", note: "not read for this package", floor: null };
  if (download.state === "unknown") {
    return {
      main: "unknown",
      floor: null,
      note:
        download.reason === "not_requested"
          ? "not requested for this package"
          : download.reason === "malformed"
            ? "npm answered an unreadable count"
            : "npm did not answer",
    };
  }
  return {
    main: download.week.toLocaleString("en-US"),
    note: "includes our CI",
    floor: `${download.aboveFloor.toLocaleString("en-US")} above floor`,
  };
}

function PackageCard({
  row,
  readable,
  npm,
}: {
  row: PackageCallRow;
  readable: boolean;
  npm: NpmDownload | undefined;
}) {
  const earliest = readable ? formatEarliestCall(row.earliestExternalCall) : "unknown";
  const download = npmCell(npm);
  return (
    <article className="admin-card admin-card-pad admin-packages-card" data-package-card={row.package}>
      <h2 className="admin-packages-card-title">
        <code title={row.package}>{row.package}</code>
      </h2>
      {!row.published ? <p className="admin-meta">not in the published release list</p> : null}
      <dl className="admin-dl">
        <dt>External calls 7d</dt>
        <dd>{readable ? row.externalCalls7d.toLocaleString("en-US") : "unknown"}</dd>
        <dt>Distinct external payers 7d</dt>
        <dd>{readable ? row.distinctExternalPayers7d.toLocaleString("en-US") : "unknown"}</dd>
        <dt>Earliest external call</dt>
        <dd data-earliest-external-call={earliest}>
          {earliest}
          {earliestNote(row, readable) ? <div className="admin-cell-sub">{earliestNote(row, readable)}</div> : null}
        </dd>
        <dt>Calls by version 7d</dt>
        <dd>
          <VersionList row={row} readable={readable} />
        </dd>
        <dt>Refusals by reason 7d</dt>
        <dd>
          <RefusalList row={row} readable={readable} />
        </dd>
        <dt>npm installs 7d</dt>
        <dd>
          {download.main}
          {download.note ? <div className="admin-cell-sub">{download.note}</div> : null}
          {download.floor ? <div className="admin-cell-sub">{download.floor}</div> : null}
        </dd>
      </dl>
    </article>
  );
}

export default async function PackagesPage() {
  const [calls, downloads] = await Promise.all([
    readPackageCalls(),
    readNpmDownloads(PUBLISHED_PACKAGES, { fixture: packagesFixturesEnabled() }),
  ]);

  const readable = calls.ok;
  const rows = calls.view.rows;
  const externalEver = rows.filter((row) => row.earliestExternalCall !== null).length;
  const publishedRows = rows.filter((row) => row.published).length;

  return (
    <main>
      <h1 className="admin-title">
        Packages <span className="admin-title-note">{publishedRows} published</span>
      </h1>
      <p className="admin-lead">
        The earliest real external call per package — the event, not the download count. A call means a
        package was executed against this service; an install that never calls is invisible to us, so{" "}
        <strong>never</strong> means no attributed call has been seen, not that nobody installed it.
      </p>
      <p className="admin-meta">
        Window: {calls.view.windowStart.slice(0, 16).replace("T", " ")} → {calls.view.windowEnd.slice(0, 16).replace("T", " ")} UTC ·{" "}
        {readable ? (
          <>
            {calls.view.attributedCalls.toLocaleString("en-US")} attributed call
            {calls.view.attributedCalls === 1 ? "" : "s"} in 7d ·{" "}
            {calls.view.externalCalls.toLocaleString("en-US")} external ·{" "}
            {externalEver.toLocaleString("en-US")} of {publishedRows} package
            {publishedRows === 1 ? "" : "s"} have ever had one
          </>
        ) : (
          "the events table could not be read"
        )}
      </p>

      {!readable ? (
        <div className="admin-card admin-card-pad" role="alert" data-packages-unreadable={calls.reason} style={{ marginBottom: 16 }}>
          <h2 className="admin-section">The call columns could not be read.</h2>
          <p className="admin-meta">A failed read, not a quiet week.</p>
          <p>
            The reason is <code>{calls.reason}</code>. A missing service key, a forbidden table or an unreachable project is shown as{" "}
            <code>unknown</code>, never as <code>never</code> or <code>0</code>. The npm numbers below are independent and
            may still be measured.
          </p>
        </div>
      ) : null}

      {readable && calls.view.truncated ? (
        <div className="admin-card admin-card-pad" role="status" data-packages-truncated="1" style={{ marginBottom: 16 }}>
          <h2 className="admin-section">Window truncated</h2>
          <p className="admin-meta">Most recent 20,000 attributed rows</p>
          <p>
            The earliest date below is therefore the earliest within that set, not necessarily the first call ever.
          </p>
        </div>
      ) : null}

      {readable && calls.view.externalCalls === 0 ? (
        <div className="admin-card admin-card-pad" role="status" data-packages-no-external="1" style={{ marginBottom: 16 }}>
          <h2 className="admin-section">No package has an external call in this window.</h2>
          <p className="admin-meta">Installs include our own CI; an install is not a call.</p>
          <p>
            The first row whose earliest date stops saying <code>never</code> is the one that matters.
          </p>
        </div>
      ) : null}

      {/*
        Two presentations, one data source. The table is the wide-desktop answer; below 1500px seven
        columns cannot fit without horizontal scrolling, so the same rows become cards. The evaluator
        never has to swipe a table to reach the earliest-call column.
      */}
      <div className="admin-packages-desktop" style={{ overflowX: "auto" }}>
        <table className="admin-table admin-packages-grid" data-packages-table>
          <caption className="visually-hidden">
            External calls per published package, the first one seen, calls by version, refusals by reason, and the
            floor-subtracted npm install count
          </caption>
          <thead>
            <tr>
              <th scope="col">Package</th>
              <th scope="col">External calls 7d</th>
              <th scope="col">Distinct external payers 7d</th>
              <th scope="col">Earliest external call</th>
              <th scope="col">Calls by version 7d</th>
              <th scope="col">Refusals by reason 7d</th>
              <th scope="col">npm installs 7d</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const npm = npmCell(downloads[row.package]);
              const earliest = readable ? formatEarliestCall(row.earliestExternalCall) : "unknown";
              return (
                <tr key={row.package} data-package-row={row.package}>
                  <td>
                    <code title={row.package}>{row.package}</code>
                    {!row.published ? (
                      <div className="admin-cell-sub">not in the published release list</div>
                    ) : null}
                  </td>
                  <td data-external-calls={readable ? row.externalCalls7d : "unknown"}>
                    {readable ? row.externalCalls7d.toLocaleString("en-US") : "unknown"}
                  </td>
                  <td data-external-payers={readable ? row.distinctExternalPayers7d : "unknown"}>
                    {readable ? row.distinctExternalPayers7d.toLocaleString("en-US") : "unknown"}
                  </td>
                  <td data-earliest-external-call={earliest}>
                    {earliest}
                    {earliestNote(row, readable) ? (
                      <div className="admin-cell-sub">{earliestNote(row, readable)}</div>
                    ) : null}
                  </td>
                  <td data-calls-by-version={readable ? "measured" : "unknown"}>
                    <VersionList row={row} readable={readable} />
                  </td>
                  <td data-refusals-by-reason={readable ? "measured" : "unknown"}>
                    <RefusalList row={row} readable={readable} />
                  </td>
                  <td data-npm-week={npm.main}>
                    {npm.main}
                    {npm.note ? <div className="admin-cell-sub">{npm.note}</div> : null}
                    {npm.floor ? <div className="admin-cell-sub">{npm.floor}</div> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="admin-packages-cards" data-packages-cards>
        {rows.map((row) => (
          <PackageCard key={row.package} row={row} readable={readable} npm={downloads[row.package]} />
        ))}
      </div>

      <section className="admin-card admin-card-pad" style={{ marginTop: 16 }}>
        <h2 className="admin-section" style={{ marginTop: 0 }}>
          What is counted
        </h2>
        <p className="admin-lead" style={{ margin: 0 }}>
          <strong>External</strong> means a call carrying a <code>client_package</code> whose provenance is not{" "}
          <code>our-probe</code>, <code>dev-loadgen</code> or <code>operator-agent</code>. Both stored shapes are read:{" "}
          <code>caller_provenance</code> on new rows and <code>source</code> on older ones. <code>unknown-agent</code> is
          counted — it is the absence of a label, not a claim that the caller is external.
        </p>
        <p className="admin-meta" style={{ marginTop: 12, marginBottom: 0 }}>
          npm installs are npm&apos;s last-week tarball count, <strong>including our own CI</strong>. The{" "}
          {NPM_CI_FLOOR_PER_WEEK.toLocaleString("en-US")}/week floor was measured {NPM_CI_FLOOR_MEASURED_ON} and is
          subtracted above; source: {NPM_CI_FLOOR_SOURCE}. The number is liveness, not demand — the calls are the event.
        </p>
      </section>
    </main>
  );
}

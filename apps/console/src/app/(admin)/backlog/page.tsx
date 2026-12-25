import type { Metadata } from "next";
import Link from "next/link";
import "../../landing.css";
import { readBacklogRows } from "@/lib/backlog-rows";
import { IDEAS } from "@/lib/business-ideas";
import { BacklogTable, type BacklogRow } from "@/components/backlog-table";

/**
 * The backlog — operator-only on `admin.paystage.xyz` (#1068), and a full-width data table.
 *
 * The page used to be unlisted but public on `paystage.xyz`. Since #1068 the marketing host answers 404 for
 * `/backlog*` and the admin host serves it behind the existing SIWE session and allowlist; moving the host did
 * not change the page.
 *
 * Two things changed on 2026-12-02, both at the operator's request:
 *  - **full width.** The page was `lp-prose` (a centred column), which is right for a claim and wrong for a table. A data table needs the
 *    viewport, and this one uses it: the search box, the state filter and the sort controls sit in one toolbar above the rows.
 *  - **sort, filter, search.** `@tanstack/react-table` with `getSortedRowModel` and `getFilteredRowModel`, from shadcn's data-table contract.
 *    **Priority rows pin to the top of every sort** — they are the operator's own "do this next" — and a closed row keeps its date visible,
 *    because a page that shows what is open without showing what closed is an inventory, not a record.
 *
 * What is published, and what is not, is unchanged: number, title, state, size, gate, closing date. The bodies stay in the ops tree.
 * The staleness sentence stays: a backlog page that quietly shows last week's list is worse than one that admits the date.
 */
/**
 * #689 re-land: the first attempt 500'd because every request rendered 546 rows, and this Worker's CPU budget is measured in
 * milliseconds — the same constraint that took the board down earlier the same day (`07439e2`). A minute of cache turns ~60 renders
 * into one; the page states when it read, so a minute of staleness is visible rather than implied, and the count guard compares what
 * the table holds to what the page says.
 */
export const revalidate = 60;

export const metadata: Metadata = {
  title: "Backlog",
  description: "What is open and what is done, as a table.",
  robots: { index: false, follow: false, nocache: true },
};

const DATE = new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland" });

export default async function BacklogPage() {
  /**
   * #689: the page reads `backlog_rows` at request time. The committed snapshot is gone from this route — it was serving a file a day
   * old while the table held the same rows refreshed hourly, and every check passed because none compared the two.
   *
   * A failed read is shown as a failed read. Falling back to the JSON would restore exactly the silence this row exists to end.
   */
  const read = await readBacklogRows();
  const generated = new Date();
  const ageDays = 0;
  /**
   * **The payload is trimmed before it crosses to the client (#661).**
   *
   * The page measured 334 KB and was one of only two routes answering 500 on the Worker while every smaller page stayed 200 — the render that fails is the one carrying
   * the most serialised data. A closed row's summary and done-when are history: the table shows its number, its title, its closing date and the evidence line, which is
   * all a reader of *"what happened"* needs. Dropping those two fields from finished rows cut the payload by roughly a third without removing anything a reader came for.
   */
  if (!read.ok) {
    return (
      <main className="lp-wide">
        <div className="lp-wide-head">
          <h1 className="admin-title">Backlog</h1>
          <p className="admin-lead">
            The backlog could not be read from the database ({read.reason}). This page deliberately does not fall back to a
            committed file: a stale list that looks current is worse than an honest outage.
          </p>
        </div>
      </main>
    );
  }
  const rows = read.rows.map((row) => (row.done ? { ...row, summary: null } : row));

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <h1 className="admin-title">Backlog</h1>
        <p className="admin-lead lp-lead">
          {rows.filter((row) => !row.done).length} open, {rows.filter((row) => row.done).length} done — {rows.length} entries, read
          from the queue&apos;s own table at request time.
        </p>
        <p className="lp-note">
          Read {DATE.format(generated)} from <code>backlog_rows</code>, the table the queue writes to. Each row carries its claim,
          the condition that closes it, and what gates it; the working notes stay in the queue.
        </p>
        <p className="lp-note">
          A closed row carries its <strong>PIR</strong> — the review that re-read the done-when, linked the evidence and gave a
          pass/fail verdict. A closed row with no readable PIR says <em>no PIR</em> rather than rendering blank; the check that
          makes that a failure is <code>scripts/check-closure-pir.mjs</code>.
        </p>
      </div>

      <section aria-labelledby="business-ideas">
        <h2 id="business-ideas">Business-idea pages</h2>
        <p>
          {IDEAS.length} business ideas in this backlog have their own page: progress, TAM with its basis and
          date, competitors with their stated source, and the data&apos;s size, licence and provenance.
        </p>
        <ul>
          {IDEAS.map((idea) => (
            <li key={idea.slug}>
              <Link href={`/backlog/${idea.slug}`}>{idea.title}</Link>
            </li>
          ))}
        </ul>
        <p className="lp-note">
          Every source behind those pages, with what it is and when it was read, is on the{" "}
          <Link href="/backlog/sources">sources table</Link>.
        </p>
      </section>

      <BacklogTable rows={rows} />
    </main>
  );
}

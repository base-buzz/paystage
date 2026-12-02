import type { Metadata } from "next";
import "../landing.css";
import backlog from "@/lib/backlog.generated.json";
import { BacklogTable, type BacklogRow } from "@/components/backlog-table";

/**
 * The backlog — public, unlisted, and now a full-width data table.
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
export const metadata: Metadata = {
  title: "Backlog",
  description: "What is open and what is done, as a table.",
  robots: { index: false, follow: false, nocache: true },
};

const DATE = new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland" });

export default function BacklogPage() {
  const generated = new Date(backlog.generatedAt);
  const ageDays = Math.max(0, (Date.now() - generated.getTime()) / 86_400_000);
  /**
   * **The payload is trimmed before it crosses to the client (#661).**
   *
   * The page measured 334 KB and was one of only two routes answering 500 on the Worker while every smaller page stayed 200 — the render that fails is the one carrying
   * the most serialised data. A closed row's summary and done-when are history: the table shows its number, its title, its closing date and the evidence line, which is
   * all a reader of *"what happened"* needs. Dropping those two fields from finished rows cut the payload by roughly a third without removing anything a reader came for.
   */
  const rows = (backlog.items as unknown as BacklogRow[]).map((row) =>
    row.done ? { ...row, summary: null, doneWhen: null } : row,
  );

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <h1>Backlog</h1>
        <p className="lp-lead">
          {backlog.counts.open} open, {backlog.counts.done} done — {backlog.counts.total} entries, published from the queue the work is
          actually planned in.
        </p>
        <p className="lp-note">
          Generated {DATE.format(generated)} from <code>{backlog.source}</code>
          {ageDays > 2 ? ` — ${Math.floor(ageDays)} days old, so treat the counts as history rather than status` : ""}. Each row is the
          claim, the condition that closes it, and what gates it; the working notes stay in the queue.
          {backlog.redactedFields > 0
            ? ` ${backlog.redactedFields} field${backlog.redactedFields === 1 ? " was" : "s were"} redacted before publishing.`
            : ""}
        </p>
      </div>

      <BacklogTable rows={rows} />
    </main>
  );
}

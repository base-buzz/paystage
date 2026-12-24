import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import {
  BARRIER_NOTE,
  COST_LABEL,
  READ_ON,
  ROWS,
  UNREAD,
  assertAccessBarriers,
  barrierCensus,
  groupedRows,
  hostOf,
  readDates,
  type Barrier,
} from "@/lib/access-barriers";

/**
 * `/access-barriers` — backlog #972.
 *
 * One row per vertical and data source we sell into: the barrier to consuming that data, what it
 * costs to hold the access, and the URL, exact sentence and read date behind both. The page exists
 * because "we can get this data" and "we can get this data for free" are different claims, and the
 * second one is the one that gets guessed.
 *
 * `assertAccessBarriers()` stops the build when a barrier or a cost loses its citation, when a
 * `none` row has no sentence proving no approval is needed, or when a paid plan has no amount or no
 * interval. The table is the one place where a `none` can exist, so the guard is the page.
 */

export const metadata: Metadata = {
  title: "Access barriers, by vertical, with the cost to hold",
  description:
    "For every vertical we sell into: the barrier to consuming the data, the cost to hold that access, and the URL, exact quoted sentence and read date behind both. A `none` barrier is printed only with a sentence showing no approval is needed.",
  alternates: { canonical: "https://paystage.xyz/access-barriers" },
};

// A build with a guessed barrier, an uncited cost or a `none` without its sentence does not render.
assertAccessBarriers();

const BARRIER_CLASS: Record<Barrier, string> = {
  none: "lp-barrier-none",
  registration: "lp-barrier-registration",
  "manual approval": "lp-barrier-approval",
  "paid plan": "lp-barrier-paid",
  "contract only": "lp-barrier-contract",
};

const BARRIER_MEANING: Record<Barrier, string> = {
  none: "Anyone may consume the data as its licence stands. Printed only beside a sentence that says no approval is needed.",
  registration: "A self-serve account, key or token is required. The row states the route and the price of the registration.",
  "manual approval": "A person or body must approve access. When the source publishes no price for it, the cost reads exactly unknown — not stated.",
  "paid plan": "A published price buys the access. The row states the amount and the interval that amount buys.",
  "contract only": "Access exists only under a negotiated agreement. If no price is published, the cost is unknown — not stated, never a zero.",
};

const groups = groupedRows();
const census = barrierCensus();
const cited = ROWS.reduce((sum, row) => sum + row.evidence.length, 0);

export default function AccessBarriersPage() {
  return (
    <main className="lp-wrap lp-prose lp-access-barriers">
      <p className="lp-eyebrow">ACCESS BARRIERS · BY VERTICAL · WHAT IT COSTS TO HOLD</p>
      <h1>What stands between a buyer and the data, and what the access costs</h1>
      <p className="lp-lead">
        {ROWS.length} data sources across {groups.length} verticals. Every row names the barrier to consuming the data,
        the cost to hold that access, the page it was read from, the exact sentence that states it, and the date it was
        read. {cited} quoted sentences are cited below; none of the numbers is inferred.
      </p>
      <p>
        The barrier is a fact about <strong>consuming</strong> the data, not a licence to resell it. Two court-document
        rows below can be bought and still not be resold — that finding is quoted on <Link href="/catalogue">/catalogue</Link>{" "}
        and is not softened here. A page that let &ldquo;free to read&rdquo; imply &ldquo;free to resell&rdquo; would be
        the failure this table is meant to prevent.
      </p>

      <section aria-labelledby="census-heading">
        <h2 id="census-heading">The barrier census</h2>
        <p>
          Counted from the rows below, not typed. The five barriers are the complete set; a barrier nobody uses prints a
          zero instead of disappearing.
        </p>
        <div className="lp-compare-scroll">
          <table className="lp-compare-table">
            <caption>A row counts once, under the barrier its own evidence proves.</caption>
            <thead>
              <tr>
                <th scope="col">Barrier</th>
                <th scope="col">Rows</th>
                <th scope="col">What it means here</th>
              </tr>
            </thead>
            <tbody>
              {census.map((entry) => (
                <tr key={entry.barrier} data-barrier-census={entry.barrier} data-barrier-count={entry.rows}>
                  <th scope="row">
                    <span className={`lp-barrier-badge ${BARRIER_CLASS[entry.barrier]}`}>{entry.barrier}</span>
                  </th>
                  <td>{entry.rows}</td>
                  <td>{BARRIER_MEANING[entry.barrier]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="lp-catalogue-basis">{BARRIER_NOTE}</p>
        <p>
          <strong>How a cost is stated.</strong> Four shapes are kept apart, because they are not the same fact:{" "}
          <strong>{COST_LABEL.free}</strong> (no charge), <strong>{COST_LABEL["free-with-registration"]}</strong> (no
          charge, but the row gives the route), <strong>{COST_LABEL["paid-plan"]}</strong> (an amount and the interval
          it buys), <strong>{COST_LABEL.unknown}</strong> (nobody published a price, so the cell says{" "}
          <code>unknown — not stated</code>), and <strong>{COST_LABEL["contract-only"]}</strong> (access is negotiated;
          the price is not published).
        </p>
      </section>

      <section aria-labelledby="table-heading">
        <h2 id="table-heading">Every source, its barrier, and the cost to hold</h2>
        <p>
          Read on the dates in the last column, which are not all the same day. A row with more than one date has more
          than one sentence; both are printed.
        </p>
        <div className="lp-compare-scroll">
          <table className="lp-compare-table lp-barrier-table">
            <caption>
              One row per data source. The quoted sentence is the evidence: it is the sentence the barrier and the cost
              are read from, not a summary of the page.
            </caption>
            <thead>
              <tr>
                <th scope="col">Vertical</th>
                <th scope="col">Data source</th>
                <th scope="col">Barrier</th>
                <th scope="col">Cost to hold</th>
                <th scope="col">Source URL</th>
                <th scope="col">Quoted sentence</th>
                <th scope="col">Read</th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.vertical} data-vertical={group.vertical}>
                {group.rows.map((row, index) => (
                  <tr key={row.id} data-barrier-row={row.id} data-barrier={row.barrier} data-cost-kind={row.cost.kind}>
                    {index === 0 ? (
                      <th scope="rowgroup" rowSpan={group.rows.length}>
                        {group.vertical}
                      </th>
                    ) : null}
                    <td>
                      <strong>{row.source}</strong>
                      {row.note ? <span className="lp-catalogue-basis">{row.note}</span> : null}
                    </td>
                    <td>
                      <span className={`lp-barrier-badge ${BARRIER_CLASS[row.barrier]}`}>{row.barrier}</span>
                    </td>
                    <td>
                      <span className="lp-barrier-cost">{COST_LABEL[row.cost.kind]}</span>
                      <span className="lp-barrier-cost-text">{row.cost.text}</span>
                      {row.barrier === "paid plan" ? (
                        <span className="lp-barrier-terms">
                          amount: {row.cost.amount} · interval: {row.cost.interval}
                        </span>
                      ) : null}
                      {row.cost.kind === "free-with-registration" ? (
                        <a className="lp-compare-source" href={row.cost.registrationRoute}>
                          registration route
                        </a>
                      ) : null}
                      {row.cost.detail ? <span className="lp-catalogue-basis">{row.cost.detail}</span> : null}
                    </td>
                    <td>
                      <ul className="lp-barrier-urls">
                        {[...new Set(row.evidence.map((evidence) => evidence.url))].map((url) => (
                          <li key={url}>
                            <a href={url} target="_blank" rel="noreferrer noopener">
                              {hostOf(url)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      <ul className="lp-barrier-quotes">
                        {row.evidence.map((evidence, evidenceIndex) => (
                          <li key={`${row.id}-quote-${evidenceIndex}`}>
                            &ldquo;{evidence.quote}&rdquo;
                            <span className="lp-barrier-proof">proves: {evidence.proves}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="lp-barrier-dates">
                      {readDates(row).map((date, dateIndex) => (
                        <span key={date}>
                          {dateIndex > 0 ? <span className="lp-barrier-date-sep"> · </span> : null}
                          <span className="lp-barrier-date">{date}</span>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <p className="lp-compare-note">
          Every row was built on {READ_ON}. The read dates in the table are the sources&apos;, and a price is evidence
          for the day its page was read, not a live quote.
        </p>
      </section>

      <section aria-labelledby="unread-heading">
        <h2 id="unread-heading">What we could not read</h2>
        <p>
          A source with no established access path is <strong>not</strong> printed as <code>none</code>. It appears here
          with the reason, and it has no barrier and no cost, because neither was read.
        </p>
        <ul className="lp-barrier-unread">
          {UNREAD.map((entry) => (
            <li key={entry.url} data-unread={entry.name}>
              <strong>{entry.name}</strong>{" "}
              <a href={entry.url} target="_blank" rel="noreferrer noopener">
                {entry.url}
              </a>{" "}
              — read {entry.readOn} — &ldquo;{entry.quote}&rdquo;. {entry.reason}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="limits-heading">
        <h2 id="limits-heading">What this page does not claim</h2>
        <ul>
          <li>
            <strong>No guessed barrier.</strong> A <code>none</code> is printed only beside a quoted sentence that says
            no approval is needed. The guard fails the build if that sentence is missing, so the page cannot show a
            vertical with no established access path as free.
          </li>
          <li>
            <strong>No price from silence.</strong> A contract with no published price reads <code>unknown — not stated</code>.
            A zero would be a price the source never stated, and a blank would read as free.
          </li>
          <li>
            <strong>No per-call comparison.</strong> A monthly plan, a per-page fee and a per-document fee are different
            units. This table states each in its own unit; it does not average them or pick a winner. The unit-level
            comparison is on <Link href="/compare/prices">/compare/prices</Link>.
          </li>
          <li>
            <strong>No claim that the list is exhaustive.</strong> {ROWS.length} sources across {groups.length}{" "}
            verticals is what was read and cited. A vendor nobody read is not evidence that no vendor exists.
          </li>
        </ul>
      </section>

      <p className="lp-compare-note">
        The services, our prices and the resale basis are on <Link href="/catalogue">/catalogue</Link>; the margins are on{" "}
        <Link href="/pricing">/pricing</Link>; the per-unit vendor comparison is on{" "}
        <Link href="/compare/prices">/compare/prices</Link>.
      </p>
    </main>
  );
}

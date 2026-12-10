import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import {
  CATALOGUE,
  assertCatalogue,
  sourcesForRow,
  statusCensus,
} from "@/lib/service-catalogue";
import { READ_ON } from "@/lib/price-comparison";
import { READ_ON as HUMAN_READ_ON } from "@/lib/human-services";

/** The later of the two source dates: the page is only as fresh as its oldest file. */
const BUILT_ON = [READ_ON, HUMAN_READ_ON].sort().pop()!;

/**
 * `/catalogue` — backlog #968.
 *
 * One row per per-call human service this repo sells or could sell, and the gap status beside it.
 * The table exists to show what is missing: a service with no vendor, a vendor with no published
 * price, a service a licence forbids us from reselling. An empty cell is the point, so the page
 * renders text there and never a number.
 *
 * Nothing here is a new price. The service, our price and the resale basis come from
 * `human-services.json` (#965); the vendor prices and their quoted sentences come from
 * `price-comparison.json` (#966). The gap status is derived from those two by
 * `service-catalogue.ts`, and `assertCatalogue()` stops the build if a status has no basis, a
 * vendor number has no source or date, or a `no public vendor` row carries a price.
 *
 * The table lists; it does not compare. Each row carries its own unit in the unit column and beside
 * every number, and no two rows share a comparison column, which is #966's rule kept intact.
 */

export const metadata: Metadata = {
  title: "Per-call service catalogue, with gaps",
  description:
    "The per-call human services we sell or could sell, each with its price, its vendors, its unit, and a gap status derived from the data: covered, vendor exists but publishes no price, no public vendor, or not resellable. Every vendor number carries its source and read date.",
  alternates: { canonical: "https://paystage.xyz/catalogue" },
};

// A build whose status has no basis in the data does not render at all.
assertCatalogue();

const BADGE: Record<string, string> = {
  covered: "lp-gap-covered",
  "vendor exists, no quoted price": "lp-gap-unquoted",
  "no public vendor": "lp-gap-missing",
  "not resellable": "lp-gap-blocked",
};

/** A stable anchor fragment for a vendor name, since a URL is not a safe fragment in every browser. */
function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const census = statusCensus();
const gaps = census.filter((entry) => entry.status !== "covered").reduce((sum, entry) => sum + entry.count, 0);

export default function CataloguePage() {
  return (
    <main className="lp-wrap lp-prose">
      <p className="lp-eyebrow">CATALOGUE · PER-CALL SERVICES · GAP STATUS DERIVED</p>
      <h1>What we sell per call, and the gap beside each row</h1>
      <p className="lp-lead">
        {CATALOGUE.length} per-call human services, each with our price, the vendors a public page prices, the unit that
        price buys, and a gap status computed from the two committed source files. {gaps} of {CATALOGUE.length} rows
        carry a gap. The gap column is not a to-do list: it is the honest state of what a buyer can and cannot get
        from a vendor today.
      </p>

      <section aria-labelledby="census-heading">
        <h2 id="census-heading">The gap census</h2>
        <p>
          Counted from the rows below, not typed. A status with a zero is printed as a zero: a gap nobody has does not
          stop being one of the four states.
        </p>
        <div className="lp-compare-scroll">
          <table className="lp-compare-table">
            <caption>Every row counts once, under the status its own data derives.</caption>
            <thead>
              <tr>
                <th scope="col">Gap status</th>
                <th scope="col">Rows</th>
                <th scope="col">What it means here</th>
              </tr>
            </thead>
            <tbody>
              {census.map((entry) => (
                <tr key={entry.status} data-census-status={entry.status} data-census-count={entry.count}>
                  <th scope="row">
                    <span className={`lp-gap-badge ${BADGE[entry.status]}`}>{entry.status}</span>
                  </th>
                  <td>{entry.count}</td>
                  <td>
                    {entry.status === "covered" && (
                      <>
                        At least one vendor publishes a quotable price in the service&apos;s own unit. The vendor column
                        names it; the unit column applies to the row, not to a comparison.
                      </>
                    )}
                    {entry.status === "vendor exists, no quoted price" && (
                      <>
                        A vendor is named and its page was read, and no page states a price in this unit. The number is
                        absent because the source did not state one.
                      </>
                    )}
                    {entry.status === "no public vendor" && (
                      <>
                        No vendor is recorded in either source. The vendor cell says so and carries no number — that
                        emptiness is the finding.
                      </>
                    )}
                    {entry.status === "not resellable" && (
                      <>
                        A quoted term forbids resale. The vendor&apos;s retail price is shown as evidence of the cost; our
                        resale price and any margin are not.
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="table-heading">
        <h2 id="table-heading">The catalogue</h2>
        <p>
          One row per service. <strong>This table lists, it does not compare</strong>: every price is per the row&apos;s
          own unit, and the unit is repeated in the price cell and in the unit column. No number on this page is set
          beside another in a different unit, averaged, or converted.
        </p>
        <div className="lp-compare-scroll">
          <table className="lp-compare-table lp-price-table lp-catalogue-table">
            <caption>
              Service · our price · vendor(s) · unit · gap status · sources with their read dates. Built{" "}
              {BUILT_ON} from the two committed source files.
            </caption>
            <thead>
              <tr>
                <th scope="col">Service — what one unit buys</th>
                <th scope="col">Our price</th>
                <th scope="col">Vendor(s)</th>
                <th scope="col">Unit</th>
                <th scope="col">Gap status</th>
                <th scope="col">Source(s) · read date(s)</th>
              </tr>
            </thead>
            <tbody>
              {CATALOGUE.map((row) => {
                const sources = sourcesForRow(row);
                const resellable = row.resaleStatus === "resellable";
                return (
                  <tr key={row.id} data-service-id={row.id} data-gap-status={row.status} data-unit={row.unitId}>
                    <th scope="row">
                      <span className="lp-compare-capability">{row.name}</span>
                      <span className="lp-compare-definition">{row.unit}</span>
                    </th>

                    <td
                      data-price-cell={row.ourPrice ? "our" : "none"}
                      data-unit={row.unitId}
                      data-price-usd={row.ourPrice ? row.ourPrice.priceLowUsd : undefined}
                    >
                      {row.ourPrice ? (
                        <span className="lp-price-cell lp-price-ours">
                          <span className="lp-price-number">{row.ourPrice.priceText}</span>
                          <a className="lp-compare-source" href={`#cat-our-${row.id}`}>
                            source · our repo · read {row.ourPrice.readOn}
                          </a>
                          <span className="lp-price-unit">{row.unit}</span>
                        </span>
                      ) : (
                        <span className="lp-price-missing">
                          not offered — {resellable ? "no price published" : "resale blocked"}
                        </span>
                      )}
                    </td>

                    <td data-price-cell="vendors" data-unit={row.unitId}>
                      {row.quotedVendors.length > 0 ? (
                        <ul className="lp-catalogue-vendors">
                          {row.quotedVendors.map((vendor) => (
                            <li key={`${row.id}-${vendor.id}`}>
                              <strong>{vendor.name}</strong> — {vendor.priceText}
                              <a className="lp-compare-source" href={`#cat-vendor-${row.id}-${vendor.id}`}>
                                source · {hostOf(vendor.url)} · read {vendor.readOn}
                              </a>
                            </li>
                          ))}
                          {row.unquotedVendors.map((vendor) => (
                            <li key={`${row.id}-unquoted-${vendor.name}`} className="lp-catalogue-unquoted">
                              <strong>{vendor.name}</strong> — no published per-unit price
                              <a
                                className="lp-compare-source"
                                href={`#cat-unquoted-${row.id}-${slug(vendor.name)}`}
                              >
                                source · {hostOf(vendor.url)} · read {vendor.readOn}
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : row.status === "no public vendor" ? (
                        <span className="lp-price-missing" data-gap-cell="no-public-vendor">
                          no public vendor
                        </span>
                      ) : (
                        <ul className="lp-catalogue-vendors">
                          {row.unquotedVendors.map((vendor) => (
                            <li key={`${row.id}-unquoted-${vendor.name}`} className="lp-catalogue-unquoted">
                              <strong>{vendor.name}</strong> — no published per-unit price
                              <a
                                className="lp-compare-source"
                                href={`#cat-unquoted-${row.id}-${slug(vendor.name)}`}
                              >
                                source · {hostOf(vendor.url)} · read {vendor.readOn}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>

                    <td data-unit={row.unitId}>
                      <code>{row.unit}</code>
                    </td>

                    <td data-gap-basis={row.statusBasis}>
                      <span className={`lp-gap-badge ${BADGE[row.status]}`}>{row.status}</span>
                      <span className="lp-catalogue-basis">{row.statusBasis}</span>
                    </td>

                    <td>
                      <ul className="lp-catalogue-sources">
                        {sources.map((source) => (
                          <li key={`${row.id}-${source.name}-${source.readOn}`}>
                            <strong>{source.name}</strong> —{" "}
                            {source.kind === "our repo" ? (
                              <a href={`https://github.com/base-buzz/paystage/blob/main/${source.url}`}>
                                <code>{source.url}</code>
                              </a>
                            ) : (
                              <a href={source.url} target="_blank" rel="noreferrer noopener">
                                {hostOf(source.url)}
                              </a>
                            )}{" "}
                            · read {source.readOn}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="lp-compare-note">
          {CATALOGUE.filter((row) => row.status === "no public vendor").length === 0 &&
            "No row on this page has the status no public vendor. That is a fact about these three services, not a claim that no vendor exists anywhere: the sources behind #965 and #966 are the only ones read here, and a vendor nobody read is not evidence of absence."}
        </p>
      </section>

      <section aria-labelledby="other-units-heading">
        <h2 id="other-units-heading">Vendors priced in another unit — shown apart, never counted as coverage</h2>
        <p>
          These are real prices for a neighbouring purchase, and their unit is not the service&apos;s unit. They are
          listed under their own unit and they do not turn a row into <strong>covered</strong>. A monthly subscription is
          not a per-call price, and dividing it by an assumed volume would invent the number this page refuses to print.
        </p>
        {CATALOGUE.filter((row) => row.otherUnitVendors.length > 0).map((row) => (
          <div key={row.id} className="lp-compare-scroll">
            <table className="lp-compare-table">
              <caption>
                Service: <strong>{row.name}</strong>. Unit of these prices: their own, never {row.unit}.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Vendor</th>
                  <th scope="col">Price</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Why it does not cover the row</th>
                </tr>
              </thead>
              <tbody>
                {row.otherUnitVendors.map((vendor) => (
                  <tr key={`${row.id}-${vendor.id}`} data-other-unit={vendor.id} data-unit={vendor.unitId}>
                    <th scope="row">{vendor.name}</th>
                    <td>
                      {vendor.priceText}{" "}
                      <a className="lp-compare-source" href={`#cat-other-${row.id}-${vendor.id}`}>
                        source · {hostOf(vendor.url)} · read {vendor.readOn}
                      </a>
                    </td>
                    <td>
                      <code>{vendor.unit}</code>
                    </td>
                    <td>{vendor.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>

      {CATALOGUE.filter((row) => row.sourceConflict).map((row) => (
        <section key={`conflict-${row.id}`} aria-labelledby={`conflict-${row.id}`}>
          <h2 id={`conflict-${row.id}`}>Where the two source files disagree: {row.name}</h2>
          <p>{row.sourceConflict}</p>
          <p>
            The catalogue keeps the row <strong>{row.status}</strong> and prints no price for it. The note is here rather
            than the number, because a price we may not charge is not a price a buyer can buy.
          </p>
        </section>
      ))}

      <section aria-labelledby="resale-heading">
        <h2 id="resale-heading">The resale basis, quoted</h2>
        <p>
          A row is <strong>covered</strong> or <strong>not resellable</strong> because a page we read says so. These are
          the sentences, with the URL and the date each was read.
        </p>
        <ul>
          {CATALOGUE.map((row) => (
            <li key={`resale-${row.id}`} id={`cat-resale-${row.id}`}>
              <strong>{row.name}</strong> —{" "}
              {row.resaleStatus === "resellable" ? "resellable" : "not resellable"}:{" "}
              <a href={row.resale.url} target="_blank" rel="noreferrer noopener">
                {hostOf(row.resale.url)}
              </a>{" "}
              — read {row.resale.readOn} — &ldquo;{row.resale.quote}&rdquo;
              {row.resale.basis ? `. ${row.resale.basis}` : ""}
              {row.resale.reason ? `. ${row.resale.reason}` : ""}
              {row.resale.secondQuote ? (
                <>
                  {" "}
                  Second term:{" "}
                  <a href={row.resale.secondUrl} target="_blank" rel="noreferrer noopener">
                    {hostOf(row.resale.secondUrl!)}
                  </a>{" "}
                  — read {row.resale.secondReadOn} — &ldquo;{row.resale.secondQuote}&rdquo;
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="sources-heading">
        <h2 id="sources-heading">Every number&apos;s source, sentence and read date</h2>
        <p>
          Our prices cite the committed repo file they ship from; a vendor price cites the page it was read from. A
          number with no entry here is a defect, and the build fails before this section can be missing one.
        </p>
        <ol className="lp-price-sources">
          {CATALOGUE.flatMap((row) => [
            ...(row.ourPrice
              ? [
                  <li key={`cat-our-${row.id}`} id={`cat-our-${row.id}`}>
                    <strong>
                      Our price — {row.name} ({row.ourPrice.priceText})
                    </strong>{" "}
                    <a href={`https://github.com/base-buzz/paystage/blob/main/${row.ourPrice.source}`}>
                      <code>{row.ourPrice.source}</code>
                    </a>{" "}
                    — read {row.ourPrice.readOn} — &ldquo;{row.ourPrice.quote}&rdquo;. {row.ourPrice.status}.
                  </li>,
                ]
              : []),
            ...row.quotedVendors.map((vendor) => (
              <li key={`cat-vendor-${row.id}-${vendor.id}`} id={`cat-vendor-${row.id}-${vendor.id}`}>
                <strong>
                  {vendor.name} — {vendor.priceText}
                </strong>{" "}
                <a href={vendor.url} target="_blank" rel="noreferrer noopener">
                  {vendor.url}
                </a>{" "}
                — read {vendor.readOn} — &ldquo;{vendor.quote}&rdquo;
              </li>
            )),
            ...row.unquotedVendors.map((vendor) => (
              <li
                key={`cat-unquoted-${row.id}-${slug(vendor.name)}`}
                id={`cat-unquoted-${row.id}-${slug(vendor.name)}`}
              >
                <strong>{vendor.name} — no published per-unit price</strong>{" "}
                <a href={vendor.url} target="_blank" rel="noreferrer noopener">
                  {vendor.url}
                </a>{" "}
                — read {vendor.readOn} — &ldquo;{vendor.quote}&rdquo;. {vendor.reason}
              </li>
            )),
            ...row.otherUnitVendors.map((vendor) => (
              <li key={`cat-other-${row.id}-${vendor.id}`} id={`cat-other-${row.id}-${vendor.id}`}>
                <strong>
                  {vendor.name} — {vendor.priceText} ({vendor.unit})
                </strong>{" "}
                <a href={vendor.url} target="_blank" rel="noreferrer noopener">
                  {vendor.url}
                </a>{" "}
                — read {vendor.readOn} — &ldquo;{vendor.quote}&rdquo;. {vendor.reason}
              </li>
            )),
          ])}
        </ol>
      </section>

      <section aria-labelledby="limits-heading">
        <h2 id="limits-heading">What this page does not claim</h2>
        <ul>
          <li>
            <strong>No vendor or price is invented to fill a gap.</strong> A row with no vendor says{" "}
            <em>no public vendor</em> and carries no number. A row with a vendor that publishes no price says so and
            carries no number. Both are the finding, not a failure of the page.
          </li>
          <li>
            <strong>No cross-unit comparison.</strong> Every price is per its own unit; the unit column applies to its
            own row. Two rows with different units are never set beside each other to imply one is cheaper.
          </li>
          <li>
            <strong>Not a market survey.</strong> The vendor list is what #965 and #966 read, on the dates beside each
            number. A vendor nobody read is not evidence that no vendor exists.
          </li>
          <li>
            <strong>A published price is not a sale.</strong> Each of our prices carries the status it had in the source
            file; none is described as charged revenue.
          </li>
        </ul>
      </section>

      <p className="lp-compare-note">
        The margins behind each resellable row are on <Link href="/pricing">/pricing</Link>; the vendor-by-vendor unit
        comparison is on <Link href="/compare/prices">/compare/prices</Link>; the barrier and the cost to hold each
        vendor&apos;s access are on <Link href="/access-barriers">/access-barriers</Link>. This page is the index that
        marks the gaps between them.
      </p>
    </main>
  );
}

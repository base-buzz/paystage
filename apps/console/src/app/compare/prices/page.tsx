import type { Metadata } from "next";
import Link from "next/link";
import "../../landing.css";
import {
  COMPARISON,
  INCOMPARABLE,
  NOT_READ,
  PRODUCTS,
  READ_ON,
  SELECTION,
  UNIT_RULE,
  assertComparison,
  incomparableGroups,
  priceText,
  productGroups,
  usd,
  vendorCells,
} from "@/lib/price-comparison";
import { SETTLEMENT_COST, settlementCostUsdLabel } from "@/lib/settlement-cost";

/**
 * `/compare/prices` — backlog #966.
 *
 * A per-call price beside the two closest public per-call vendors, one unit per column. The page is
 * deliberately not at `/compare`: that address is the wallet capability matrix (#366), and replacing it
 * would delete a live comparison to add another. `/compare/prices` is the price comparison, linked from
 * the wallet matrix and from `/pricing`.
 *
 * The table cannot mix units by construction: `productGroups()` groups by `unitId`, and `unitGroup()`
 * throws if a member's unit differs from the column's. A per-month or per-user price is rendered in its
 * own labelled group, never in the per-call table and never averaged into it. Every number links to its
 * own footnote, which carries the URL (or, for our own price, the repo path), the exact quoted words and
 * the read date.
 */

export const metadata: Metadata = {
  title: "Per-call price comparison",
  description:
    "Our per-call prices beside the two closest public per-call vendors, one unit per column, with the URL, the exact quoted sentence and the read date behind every number. Per-month and per-user prices are shown separately, never averaged in.",
  alternates: { canonical: "https://paystage.xyz/compare/prices" },
};

// A build with a missing source, a missing date or a mixed unit does not render at all.
assertComparison();

interface Footnote {
  id: string;
  name: string;
  /** A URL for a third party, a repo path for our own price. */
  source: string;
  isUrl: boolean;
  quote: string;
  readOn: string;
  note: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function PriceCell({
  footnoteId,
  text,
  unit,
  readOn,
  sourceLabel,
  ours,
}: {
  footnoteId: string;
  text: string;
  unit: string;
  readOn: string;
  sourceLabel: string;
  ours?: boolean;
}) {
  return (
    <span className={ours ? "lp-price-cell lp-price-ours" : "lp-price-cell"}>
      <span className="lp-price-number">{text}</span>
      <a className="lp-compare-source" href={`#${footnoteId}`}>
        source · {sourceLabel} · read {readOn}
      </a>
      <span className="lp-price-unit">{unit}</span>
    </span>
  );
}

export default function ComparePricesPage() {
  const footnotes: Footnote[] = [];
  const addFootnote = (footnote: Footnote) => {
    footnotes.push(footnote);
    return footnote.id;
  };

  const groups = productGroups();
  const otherUnits = incomparableGroups();

  return (
    <main className="lp-wrap lp-prose">
      <p className="lp-eyebrow">COMPARISON · PER-CALL PRICES · ONE UNIT PER COLUMN</p>
      <h1>What a call costs, beside the vendors closest to it</h1>
      <p className="lp-lead">
        One row per product we sell per call: our price, the two closest public per-call vendors&apos; prices, and the
        unit for all three. Every number links to the URL (or repo file) it came from, the exact words that state it,
        and the date it was read.
      </p>
      <p>
        Prices here are <strong>gross</strong>, not net: they are what a buyer pays before the third-party settlement
        fee. We do not subtract the facilitator&apos;s <strong>{settlementCostUsdLabel()}</strong> per payment (PayAI,
        read {SETTLEMENT_COST.readOn}) from any figure on this page. A net column would be a different table with its own
        source and date.
      </p>

      <section aria-labelledby="what-heading">
        <h2 id="what-heading">What is being compared</h2>
        <p>{UNIT_RULE}</p>
        <p>
          <strong>The object matters as much as the unit.</strong> One court document is not one court page, one
          legal-entity record is not one name match, and one screened name is not one claim. Each row names the object
          it prices; a vendor whose price buys a different object was rejected even when its unit looked the same.
        </p>
        <p>
          <strong>Closest is defined, not felt.</strong> {SELECTION.basis} Selection read on {SELECTION.readOn}.
        </p>
        <p className="lp-compare-note">
          <strong>Read dates are the vendor&apos;s.</strong> A price is evidence for the day its page was read, not a
          live quote. The page was built on {READ_ON}; each footnote carries its own date, and they are not all the
          same day.
        </p>
      </section>

      {groups.map((group) => (
        <section key={group.unitId} aria-labelledby={`group-${group.unitId}`}>
          <h2 id={`group-${group.unitId}`}>Priced {group.unit}</h2>
          <div className="lp-compare-scroll">
            <table className="lp-compare-table lp-price-table">
              <caption>
                One unit per column: every price in this table is <strong>{group.unit}</strong>. A price in another
                unit is not comparable and appears in its own group below.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Product — what one unit buys</th>
                  <th scope="col">Our price</th>
                  <th scope="col">Vendor A</th>
                  <th scope="col">Vendor B</th>
                  <th scope="col">Unit</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((product) => {
                  const our = product.our!;
                  const ourId = addFootnote({
                    id: `src-our-${product.id}`,
                    name: `Our price — ${product.name}`,
                    source: our.sourcePath,
                    isUrl: false,
                    quote: our.quote,
                    readOn: our.readOn,
                    note: our.status,
                  });
                  return (
                    <tr key={product.id} data-product={product.id} data-unit={product.unitId}>
                      <th scope="row">
                        <span className="lp-compare-capability">{product.name}</span>
                        <span className="lp-compare-definition">{product.object}</span>
                      </th>
                      <td
                        data-price-cell="our"
                        data-unit={product.unitId}
                        data-source-id={ourId}
                        data-price-usd={our.lowUsd}
                      >
                        <PriceCell
                          footnoteId={ourId}
                          text={our.priceText}
                          unit={`${group.unit} — ${priceText(our.lowUsd, our.highUsd)}`}
                          readOn={our.readOn}
                          sourceLabel="our repo"
                          ours
                        />
                      </td>
                      {vendorCells(product).map((vendor, index) => {
                        if (!vendor) {
                          return (
                            <td key={`${product.id}-missing-${index}`} data-price-cell="missing" data-unit={product.unitId}>
                              <span className="lp-price-missing">{product.missingVendorReason}</span>
                            </td>
                          );
                        }
                        const id = addFootnote({
                          id: `src-${vendor.id}`,
                          name: vendor.name,
                          source: vendor.url,
                          isUrl: true,
                          quote: vendor.quote,
                          readOn: vendor.readOn,
                          note: vendor.note ?? "",
                        });
                        return (
                          <td
                            key={vendor.id}
                            data-price-cell="vendor"
                            data-unit={vendor.unitId}
                            data-source-id={id}
                            data-price-usd={vendor.priceUsd}
                          >
                            <PriceCell
                              footnoteId={id}
                              text={vendor.priceText}
                              unit={group.unit}
                              readOn={vendor.readOn}
                              sourceLabel={hostOf(vendor.url)}
                            />
                          </td>
                        );
                      })}
                      <td data-unit={product.unitId}>
                        <code>{group.unit}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section aria-labelledby="incomparable-heading">
        <h2 id="incomparable-heading">Priced in another unit — shown apart, never averaged in</h2>
        <p>
          These vendors are real prices for a neighbouring product, but their unit is not the unit of any per-call row
          above. They are listed in their own group, labelled with that unit. None of these numbers is divided by an
          assumed volume to manufacture a per-call figure.
        </p>
        {otherUnits.map((group) => (
          <div key={group.unitId} className="lp-compare-scroll">
            <table className="lp-compare-table lp-price-table">
              <caption>
                Unit: <strong>{group.unit}</strong>. Not comparable with the per-call tables, and not included in them.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Vendor</th>
                  <th scope="col">Price</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Why it is not in a per-call column</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => {
                  const id = addFootnote({
                    id: `src-inc-${row.id}`,
                    name: row.name,
                    source: row.url,
                    isUrl: true,
                    quote: row.quote,
                    readOn: row.readOn,
                    note: row.reason,
                  });
                  return (
                    <tr key={row.id} data-incomparable={row.id} data-unit={row.unitId}>
                      <th scope="row">{row.name}</th>
                      <td data-price-cell="incomparable" data-unit={row.unitId} data-source-id={id}>
                        <PriceCell
                          footnoteId={id}
                          text={row.priceText}
                          unit={group.unit}
                          readOn={row.readOn}
                          sourceLabel={hostOf(row.url)}
                        />
                      </td>
                      <td>
                        <code>{group.unit}</code>
                      </td>
                      <td>{row.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </section>

      <section aria-labelledby="rejected-heading">
        <h2 id="rejected-heading">Rejected for being incomparable, or not read</h2>
        <ul>
          {INCOMPARABLE.map((row) => (
            <li key={row.id}>
              <strong>{row.name}</strong> — rejected from <em>{row.comparedAgainst}</em> because it is priced{" "}
              {row.unit}. {row.reason}
            </li>
          ))}
          {NOT_READ.map((row) => (
            <li key={row.name}>
              <strong>{row.name}</strong> — {row.reason} Read at{" "}
              <a className="break-all" href={row.url} target="_blank" rel="noreferrer noopener">
                {row.url}
              </a>{" "}
              on {row.readOn}: &ldquo;{row.quote}&rdquo;.
            </li>
          ))}
        </ul>
        <p>
          A vendor with no published per-call price is not a zero. The <strong>not read</strong> cells above are the
          honest state: the price may exist, but no page we read states it in words we can quote.
        </p>
      </section>

      <section aria-labelledby="sources-heading">
        <h2 id="sources-heading">Sources, exact sentences and read dates</h2>
        <p>
          Every number in the tables above references one of these by id. Our own prices cite the committed repo file
          instead of a URL, because that file is the artefact the price actually ships from.
        </p>
        <ol className="lp-price-sources">
          {footnotes.map((footnote) => (
            <li key={footnote.id} id={footnote.id}>
              <strong>{footnote.name}</strong>{" "}
              {footnote.isUrl ? (
                <a className="break-all" href={footnote.source} target="_blank" rel="noreferrer noopener">
                  {footnote.source}
                </a>
              ) : (
                <a className="break-all" href={`https://github.com/base-buzz/paystage/blob/main/${footnote.source}`}>
                  <code>{footnote.source}</code>
                </a>
              )}{" "}
              — read {footnote.readOn} — &ldquo;{footnote.quote}&rdquo;{footnote.note ? `. ${footnote.note}` : "."}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="gross-heading">
        <h2 id="gross-heading">What this page does not claim</h2>
        <ul>
          <li>
            It does not claim any vendor is cheaper overall: a per-call price ignores minimums, subscriptions and
            volume discounts, which are stated in their own unit groups instead of folded in.
          </li>
          <li>
            It does not claim any of our prices has been charged. {PRODUCTS.length} rows carry a price status of{" "}
            <em>set, not yet charged</em> or <em>committed price with no settled sale</em>; a published price is not a
            sale.
          </li>
          <li>
            It does not convert currencies. OpenCorporates publishes in pounds; its row keeps the pound figure and its
            per-month unit and is never placed in a dollar column.
          </li>
        </ul>
      </section>

      <p className="lp-compare-note">
        The wallet capability matrix is a different comparison and lives at <Link href="/compare">/compare</Link>. The
        per-call services&apos; margins are on <Link href="/pricing">/pricing</Link>. The gap status behind each service —
        covered, vendor exists but publishes no price, no public vendor, not resellable — is marked on the{" "}
        <Link href="/catalogue">service catalogue</Link>.
      </p>
    </main>
  );
}

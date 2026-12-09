import {
  INCUMBENTS,
  NO_PLATFORM_FEE,
  OUR_HALVES,
  SOURCES,
  USPS_FLOOR,
  type PriceSource,
  provenanceOf,
} from "@/lib/holder-pricing";

/**
 * A price is only publishable with its provenance. The data attributes are not decoration: the test reads them and
 * fails when a rendered price has no source or read date beside it, which is the shape rule 28 asks for.
 */
function PriceTag({ id, amount, source }: { id: string; amount: string; source: PriceSource }) {
  return (
    <span
      data-price-id={id}
      data-price-source={source.name}
      data-price-date={source.dateRead}
      className="font-semibold text-ink"
    >
      {amount}
    </span>
  );
}

/**
 * #741 — the holder product's two halves, on `/pricing`.
 *
 * There was no holder price page. `/unclaimed` prices a different product (per-query name screening for the heir
 * side), and `/pricing` is the page a reader opens for a price, so the holder product's section lives here.
 *
 * The section is built around three statements the done-when requires:
 *
 *  1. both halves are rendered separately, with the address explicitly sold without postage;
 *  2. each half sits beside the incumbents' published schedules, and the notice half sits above the USPS cost floor,
 *     with every figure carrying its source and read date;
 *  3. no platform fee is charged before the first letter.
 */
export function HolderPricingSection() {
  return (
    <section
      id="holder-product"
      aria-labelledby="holder-product-title"
      className="mt-12 rounded-lg border border-ink/10 bg-ink/[0.02] p-5"
    >
      <h2 id="holder-product-title" className="text-lg font-semibold text-ink">
        The holder product: the address half and the notice half
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink/80">
        This is the due-diligence notice product, sold to the <strong className="text-ink/80">holder</strong> that owes
        the notice. It is priced in two halves, separately, because they buy different things: an address lookup, and a
        letter that is printed, mailed and evidenced.
      </p>
      <p className="mt-2 rounded-md border border-ink/15 bg-white/60 p-3 text-sm leading-relaxed text-ink/70">
        <strong className="text-ink">Set, not yet charged.</strong> Both prices below are our product pricing from the
        project&rsquo;s research note R90 (2026-12-03). No notice has been generated or sent by this code, and the notice
        contract is still a shape in{" "}
        <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">docs/plan/notice-manifest.md</code>.
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {OUR_HALVES.map((half) => (
          <div key={half.id} className="rounded-lg border border-ink/10 bg-white/60 p-4">
            <h3 className="text-base font-semibold capitalize text-ink">The {half.half} half</h3>
            <p className="mt-1 text-sm leading-relaxed text-ink/70">{half.buys}.</p>
            <p className="mt-3 text-lg">
              <PriceTag id={half.id} amount={half.price} source={half.source} />
            </p>
            <p className="mt-1 text-xs leading-relaxed text-ink/60">{provenanceOf(half.source)}.</p>
            <p className="mt-2 text-sm leading-relaxed text-ink/80">
              <strong className="text-ink/80">
                {half.half === "address" ? "Sold without postage." : "The letter half."}
              </strong>{" "}
              {half.postage}.
            </p>
          </div>
        ))}
      </div>

      <h3 className="mt-6 text-base font-semibold text-ink">Beside what the incumbents publish</h3>
      <p className="mt-1 text-sm leading-relaxed text-ink/70">
        Our price is the left column; the right column is the incumbent&rsquo;s own published schedule, with the date it
        was read. These are comparisons of price per unit, not a claim about which service is better.
      </p>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-ink/50">
            <th className="py-1 pr-3 font-normal">half</th>
            <th className="py-1 pr-3 font-normal">our price</th>
            <th className="py-1 font-normal">incumbent benchmark</th>
          </tr>
        </thead>
        <tbody className="text-ink/80">
          <tr className="border-t border-ink/10 align-top">
            <td className="py-2 pr-3 font-medium">address</td>
            <td className="py-2 pr-3">
              <PriceTag id="holder-address-compare" amount={OUR_HALVES[0].price} source={OUR_HALVES[0].source} />
              <span className="block text-xs text-ink/60">{provenanceOf(OUR_HALVES[0].source)}</span>
            </td>
            <td className="py-2">
              Computershare{" "}
              <PriceTag id="computershare-address" amount="$3.00 per address retrieval" source={SOURCES.computershare} />
              <span className="block text-xs text-ink/60">{provenanceOf(SOURCES.computershare)}</span>
            </td>
          </tr>
          <tr className="border-t border-ink/10 align-top">
            <td className="py-2 pr-3 font-medium">notice</td>
            <td className="py-2 pr-3">
              <PriceTag id="holder-notice-compare" amount={OUR_HALVES[1].price} source={OUR_HALVES[1].source} />
              <span className="block text-xs text-ink/60">{provenanceOf(OUR_HALVES[1].source)}</span>
            </td>
            <td className="py-2">
              ClearTrust{" "}
              <PriceTag id="cleartrust-letter" amount="$5/letter" source={SOURCES.cleartrust} />
              <span className="block text-xs text-ink/60">{provenanceOf(SOURCES.cleartrust)}</span>
              <span className="mt-1 block">
                Computershare{" "}
                <PriceTag
                  id="computershare-notice"
                  amount="$2.50 per due-diligence mailing"
                  source={SOURCES.computershare}
                />
              </span>
              <span className="block text-xs text-ink/60">{provenanceOf(SOURCES.computershare)}</span>
            </td>
          </tr>
        </tbody>
      </table>

      <h3 className="mt-6 text-base font-semibold text-ink">The monthly platform schedules</h3>
      <ul className="mt-2 space-y-2 text-sm leading-relaxed text-ink/80">
        {INCUMBENTS.map((incumbent) => (
          <li key={incumbent.id}>
            <strong className="text-ink/80">{incumbent.name}:</strong>{" "}
            {incumbent.price === "no public price" ? (
              <span className="font-semibold text-ink">{incumbent.price}</span>
            ) : (
              <PriceTag id={incumbent.id} amount={incumbent.price} source={incumbent.source} />
            )}{" "}
            <span className="text-xs text-ink/60">({provenanceOf(incumbent.source)}).</span>
          </li>
        ))}
      </ul>

      <h3 className="mt-6 text-base font-semibold text-ink">The USPS cost floor under the notice</h3>
      <p className="mt-1 text-sm leading-relaxed text-ink/70">
        The notice half is the letter, so the postage it carries is a cost floor rather than our own number. Read from
        the USPS price page on 2026-12-08:
      </p>
      <ul className="mt-2 space-y-2 text-sm leading-relaxed text-ink/80">
        {USPS_FLOOR.map((rate) => (
          <li key={rate.id}>
            {rate.quote ? (
              <>
                <PriceTag id={rate.id} amount={rate.quote} source={rate.source} /> — {rate.label}.
              </>
            ) : (
              <>
                <PriceTag
                  id={rate.id}
                  amount={`${rate.from ? "from " : ""}${rate.amount}`}
                  source={rate.source}
                />{" "}
                — {rate.label} (
                <span className="text-xs text-ink/60">{provenanceOf(rate.source)}</span>).
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs leading-relaxed text-ink/60">
        The standard-letter figure is identified by elimination: it is the fourth amount on the USPS page and no label
        pairing was captured for it, so the page labels it that way wherever it appears.
      </p>

      <div className="mt-6 rounded-md border border-ink/15 bg-white/60 p-4">
        <p className="text-base font-semibold text-ink">{NO_PLATFORM_FEE}</p>
        <p className="mt-1 text-sm leading-relaxed text-ink/70">
          Our platform line is{" "}
          <PriceTag id="holder-platform" amount="$0" source={SOURCES.product} /> ({provenanceOf(SOURCES.product)}): the
          address half and the notice half are the only things priced, so a holder owes nothing until the first letter is
          sent.
        </p>
      </div>
    </section>
  );
}

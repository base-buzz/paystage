import {
  NON_FLEET_BUYERS,
  assertNonFleetBuyerTraceable,
  formatNonFleetCount,
  nonFleetBuyerClassContext,
  nonFleetBuyerHeadline,
  nonFleetBuyerSourceSentence,
  nonFleetSweepDate,
  unmappedPayeesSentence,
} from "@/lib/market-non-fleet-buyers";

/**
 * #1851 — the non-fleet buyer class on the board's fleet/buyer surfaces.
 *
 * A compact version of `NonFleetBuyerPanel` for the board pages: the class name, the headline
 * figures and the top payees (with the two named sellers the row asks for), the explicit
 * "not a fleet, not one-off" definitions, and the unmapped-payee list. Every figure and date is
 * read from the committed capture, so the board copy cannot drift from the market page.
 */
export function NonFleetBuyerClassPanel() {
  assertNonFleetBuyerTraceable();
  const capture = NON_FLEET_BUYERS;
  const unmapped = capture.unmapped;

  return (
    <section
      className="bs-section"
      id="non-fleet-buyers"
      aria-labelledby="non-fleet-buyers-heading"
      data-non-fleet-buyers
      data-non-fleet-class={capture.class.id}
      data-non-fleet-capture-date={capture.measured_on}
    >
      <h2 id="non-fleet-buyers-heading">
        Buyer classes — the {formatNonFleetCount(capture.figures.senders)} neither-payee senders are multi-seller
        buyers
      </h2>
      <p className="bs-prose" data-non-fleet-summary>
        {nonFleetBuyerHeadline(capture)}
      </p>
      <p className="bs-callout" data-non-fleet-not>
        <strong>Not a fleet and not one-off.</strong> {nonFleetBuyerClassContext(capture)}
      </p>
      <p className="bs-prose" data-non-fleet-top-unit>
        Top payees of the class — the count beside each is the R810 <span className="font-mono">transfers</span> field:
        the number of distinct senders from the class paying that payee, and the hosts in the {nonFleetSweepDate(capture)} sweep&apos;s payee → host map.
      </p>
      <ul className="bs-sellers" data-non-fleet-top-payees>
        {capture.top_payees.slice(0, 10).map((entry) => (
          <li className="bs-seller" key={entry.payee} data-non-fleet-top-payee={entry.payee}>
            <span>
              <strong>{entry.hosts.join(", ")}</strong>
            </span>
            <span className="bs-seller-num">
              {formatNonFleetCount(entry.transfers)} sender{entry.transfers === 1 ? "" : "s"} from the class
            </span>
          </li>
        ))}
      </ul>
      <p className="bs-prose" data-non-fleet-unmapped>
        <strong>
          {formatNonFleetCount(unmapped.count)} unmapped payees — a gap in the host join, not the market.
        </strong>{" "}
        {unmappedPayeesSentence(capture)}
      </p>
      <details className="bs-prose" data-non-fleet-unmapped-list>
        <summary>Show the {formatNonFleetCount(unmapped.count)} unmapped payee addresses</summary>
        <ul>
          {unmapped.payees.map((address) => (
            <li key={address}>
              <code>{address}</code>
            </li>
          ))}
        </ul>
      </details>
      <p className="bs-note" data-non-fleet-source>
        {nonFleetBuyerSourceSentence(capture)}
      </p>
    </section>
  );
}

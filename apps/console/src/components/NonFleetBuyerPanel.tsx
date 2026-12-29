import { formatCount, shortAddress } from "@/lib/market-payees";
import {
  NON_FLEET_BUYERS,
  assertNonFleetBuyerTraceable,
  formatNonFleetCount,
  nonFleetBuyerClassContext,
  nonFleetBuyerFigures,
  nonFleetBuyerHeadline,
  nonFleetBuyerSourceSentence,
  nonFleetSweepDate,
  unmappedPayeesSentence,
} from "@/lib/market-non-fleet-buyers";

/**
 * #1851 — the non-fleet buyers as a market class: multi-seller buyers.
 *
 * The 68 neither-payee senders of the R756 capture are neither the fleet nor one-off buyers.
 * The panel prints the class definition, the figures, the top payees and the 50 unmapped payees,
 * each with the R810 capture date and source. Every number is read from the committed capture;
 * `assertNonFleetBuyerTraceable` refuses a record without provenance.
 */
export function NonFleetBuyerPanel() {
  assertNonFleetBuyerTraceable();
  const capture = NON_FLEET_BUYERS;
  const figures = nonFleetBuyerFigures(capture);
  const unmapped = capture.unmapped;

  return (
    <section
      id="multi-seller-buyers"
      data-non-fleet-buyers
      data-non-fleet-class={capture.class.id}
      data-non-fleet-capture-date={capture.measured_on}
      className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5"
    >
      <h2 className="text-xl font-bold tracking-tight text-ink">
        Buyer classes — fleet, one-off, and the {formatCount(capture.figures.senders)} neither-payee senders are
        multi-seller buyers
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-fleet-summary>
        {nonFleetBuyerHeadline(capture)}
      </p>

      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-fleet-not>
        <strong>Not a fleet and not one-off.</strong> {nonFleetBuyerClassContext(capture)}
      </p>

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-non-fleet-figures>
        {figures.map((figure) => (
          <div key={figure.label} className="rounded border border-ink/10 bg-ink/[0.03] p-3">
            <dt className="text-[11px] uppercase tracking-wide text-ink/50">{figure.label}</dt>
            <dd className="mt-1 font-mono text-lg font-bold text-ink">{figure.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 rounded border border-ink/15 bg-ink/[0.04] p-4" data-non-fleet-definition>
        <h3 className="text-sm font-bold text-ink">What &ldquo;multi-seller buyer&rdquo; means</h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{capture.class.definition}</p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">
          The unit is the sender&apos;s payee diversity: a sender that pays many distinct sellers is a multi-seller
          buyer. It is a different axis from the payee-side fleet and from the #1629 monitor/test wallet class.
        </p>
      </div>

      <h3 className="mt-6 text-sm font-bold text-ink">Top payees of the {formatCount(capture.figures.senders)} senders</h3>
      <p className="mt-1 max-w-4xl text-xs leading-relaxed text-ink/55" data-non-fleet-top-unit>
        The count beside each payee is the R810 <span className="font-mono">transfers</span> field: the number of
        distinct senders from the class paying that payee (not raw transfer rows). Hosts are the {nonFleetSweepDate(capture)} sweep&apos;s payee → host map.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="mt-1 w-full border-collapse text-sm" data-non-fleet-top-payees>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">payee</th>
              <th className="py-2 pr-4 font-normal">hosts</th>
              <th className="py-2 font-normal">senders from the class</th>
            </tr>
          </thead>
          <tbody>
            {capture.top_payees.map((entry) => (
              <tr key={entry.payee} className="border-t border-ink/10" data-non-fleet-top-payee={entry.payee}>
                <td className="py-2 pr-4 font-mono text-xs" title={entry.payee}>
                  {shortAddress(entry.payee)}
                </td>
                <td className="py-2 pr-4 break-words">{entry.hosts.join(", ")}</td>
                <td className="py-2 font-mono">{formatNonFleetCount(entry.transfers)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 rounded border border-ink/15 bg-ink/[0.04] p-4" data-non-fleet-unmapped>
        <h3 className="text-sm font-bold text-ink">
          {formatCount(unmapped.count)} unmapped payees — a gap in the host join, not the market
        </h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{unmappedPayeesSentence(capture)}</p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55">{capture.unmapped.list_derivation}</p>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-ink/75" data-non-fleet-unmapped-summary>
            Show the {formatNonFleetCount(unmapped.count)} unmapped payee addresses
          </summary>
          <ul className="mt-2 grid grid-cols-1 gap-1 font-mono text-[11px] text-ink/70 sm:grid-cols-2">
            {unmapped.payees.map((address) => (
              <li key={address} className="break-all" data-non-fleet-unmapped-payee={address}>
                {address}
              </li>
            ))}
          </ul>
        </details>
      </div>

      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/55" data-non-fleet-source>
        {nonFleetBuyerSourceSentence(capture)}
      </p>
    </section>
  );
}

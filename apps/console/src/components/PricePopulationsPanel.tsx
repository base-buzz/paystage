import {
  NOT_COMPUTABLE,
  type Population,
  percentileFigure,
  percentileLabel,
} from "@/lib/price-population";
import { usdLabelWithSettlement } from "@/lib/settlement-cost";

/**
 * **#1116 — the de-duplicated distribution beside the host-listing one, each labelled with what it counts.**
 *
 * Two populations share one axis (USD per advertised call). They are not interchangeable and must not look it:
 * every percentile is rendered by `percentileLabel`, so the label itself carries the population, and the payee row
 * can never borrow the host-listing figure. When a population is not computable the cell says so in words — never a
 * blank, a zero, or the other distribution's number.
 */
export interface PopulationDistribution {
  id: string;
  /** "Host listings" or "Payee groups" — the row's own heading. */
  heading: string;
  /** What this population counts, in one sentence. */
  counts: string;
  population: Population;
  p50Usd: number | null;
  p90Usd: number | null;
}

function Figure({ valueUsd, population }: { valueUsd: number | null; population: Population }) {
  if (population.kind === "not-computable") {
    return <span className="font-semibold text-ink/50">{NOT_COMPUTABLE}</span>;
  }
  if (valueUsd === null) {
    return <span className="font-semibold text-ink/50">{percentileFigure(valueUsd, population)}</span>;
  }
  return <span className="font-semibold tabular-nums">{usdLabelWithSettlement(valueUsd)}</span>;
}

export function PricePopulationsPanel({ distributions }: { distributions: PopulationDistribution[] }) {
  const notComputable = distributions.find((distribution) => distribution.population.kind === "not-computable");

  return (
    <div className="mt-4" data-price-populations>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-2 text-left text-xs text-ink/50">
            Two populations on one axis — USD per advertised call. The <strong>host-listing</strong> row counts one
            observatory host per row, so a payee that lists many hosts is counted many times. The{" "}
            <strong>payee-group</strong> row counts one distinct payee per row, keyed on the payout address; its
            percentiles are not comparable to the listing row and are never mixed with it.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">population</th>
              <th className="py-2 pr-4 font-normal">what it counts</th>
              <th className="py-2 pr-4 font-normal">50th percentile</th>
              <th className="py-2 font-normal">90th percentile</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {distributions.map((distribution) => (
              <tr key={distribution.id} className="border-t border-ink/10" data-population-row={distribution.id}>
                <td className="py-2 pr-4 align-top font-semibold">{distribution.heading}</td>
                <td className="py-2 pr-4 align-top text-xs leading-relaxed text-ink/60">{distribution.counts}</td>
                <td className="py-2 pr-4 align-top" data-percentile-label={percentileLabel("p50", distribution.population)}>
                  <span className="block text-xs leading-relaxed text-ink/50">
                    {percentileLabel("p50", distribution.population)}
                  </span>
                  <Figure valueUsd={distribution.p50Usd} population={distribution.population} />
                </td>
                <td className="py-2 align-top" data-percentile-label={percentileLabel("p90", distribution.population)}>
                  <span className="block text-xs leading-relaxed text-ink/50">
                    {percentileLabel("p90", distribution.population)}
                  </span>
                  <Figure valueUsd={distribution.p90Usd} population={distribution.population} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notComputable && notComputable.population.kind === "not-computable" ? (
        <p className="mt-3 text-xs leading-relaxed text-ink/60" data-payee-not-computable-note>
          <strong>{notComputable.heading} are not computable yet.</strong> {notComputable.population.reason}
        </p>
      ) : null}
    </div>
  );
}

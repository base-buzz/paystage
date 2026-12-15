/**
 * #919 — the tail as three named populations, and every observatory field dated.
 *
 * A reader used to see one "unmeasured tail". This panel separates it into the three populations the
 * row names, gives the measured one its artefact and date, and says in words what the other two are
 * missing instead of borrowing a number from a different capture. Below the cards, the probe-vs-sweep
 * paragraph names both figures and both dates, and the last table dates every observatory-derived
 * field this block rests on. The `data-*` attributes are the test contract: a count without its date
 * or source cannot render, because the panel emits them together.
 */
import {
  NEVER_CHECKED,
  OBSERVATORY_FIELDS,
  SWEEP,
  TAIL_POPULATIONS,
  populationValueLabel,
  probeVsSweepSentence,
} from "@/lib/tail-populations";

export function TailPopulationsPanel() {
  return (
    <section className="mt-12" data-tail-populations>
      <h2 className="text-xl font-bold tracking-tight text-ink">
        The tail, three populations — and the date on every observatory field
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink/70" data-tail-intro>
        The unmeasured tail is not one population. It is three, and only one of them is measured in the
        committed captures: <strong>never checked</strong> is {populationValueLabel(NEVER_CHECKED)} hostnames (providers),
        read from provider-resources.generated.json (list captured {SWEEP.capturedOn}, detail read{" "}
        {SWEEP.detailReadOn}). The other two are named and left unmeasured rather than given a figure the
        artefacts do not support.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {TAIL_POPULATIONS.map((population) => {
          const measured = population.status === "measured";
          return (
            <article
              key={population.id}
              className="rounded border border-ink/10 bg-ink/[0.02] p-4"
              data-population={population.id}
              data-population-status={population.status}
              data-population-value={populationValueLabel(population)}
              data-observed-on={population.observedOn ?? "not measured"}
              data-source={population.source ?? "not measured"}
            >
              <h3 className="text-xs uppercase tracking-wide text-ink/50">{population.label}</h3>
              <p className="mt-1 text-2xl font-bold tabular-nums text-ink" data-population-count>
                {populationValueLabel(population)}{measured ? " hostnames" : ""}.
              </p>
              {measured ? (
                <p className="mt-2 text-xs leading-relaxed text-ink/60" data-population-provenance>
                  Observed {population.observedOn}. Source: {population.source}.
                </p>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-ink/60" data-population-missing>
                  <strong>Not measured:</strong> needs {population.missingMeasurement}.
                </p>
              )}
            </article>
          );
        })}
      </div>

      <p className="mt-4 rounded border border-sky-500/40 bg-sky-500/5 p-4 text-sm leading-relaxed text-ink/80" data-probe-vs-sweep>
        {probeVsSweepSentence()}
      </p>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-2 text-left text-xs text-ink/50">
            Every observatory-derived field in this coverage block, with the date it was observed and the
            artefact it came from. A field with no date does not render: the row carries both attributes.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">field</th>
              <th className="py-2 pr-4 font-normal">value</th>
              <th className="py-2 pr-4 font-normal">observed on</th>
              <th className="py-2 font-normal">artefact and capture</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {OBSERVATORY_FIELDS.map((field) => (
              <tr
                key={field.id}
                className="border-t border-ink/10"
                data-field={field.id}
                data-observed-on={field.observedOn}
                data-source={field.source}
              >
                <td className="py-2 pr-4">{field.field}</td>
                <td className="py-2 pr-4 tabular-nums">{field.value}</td>
                <td className="py-2 pr-4 tabular-nums">{field.observedOn}</td>
                <td className="py-2">{field.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

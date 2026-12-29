import Link from "next/link";
import {
  ENVELOPE_CLASSES_402,
  ENVELOPE_SAMPLE,
  compatibilitySentence,
  envelopeCompatibility,
  envelopeForHost,
  envelopeLabel,
  noChallengeHosts,
  sampledEnvelope,
  v1BodyHosts,
  type EnvelopeClass,
} from "@/lib/envelope-class";

/**
 * The envelope class on a seller row (#1616 / R589).
 *
 * The class is read from a dated probe and printed with the date it was read: the R589 sample
 * (2026-12-18) where it covers the host, else the committed payee sweep. A host neither probed is
 * `not probed` - never a guessed `v2-header`, because a default would launder an unmeasured seller
 * into the majority class.
 */
export function SellerEnvelope({ host }: { host: string }) {
  const sampled = sampledEnvelope(host);
  const read = envelopeForHost(host);
  const value: EnvelopeClass | null = sampled ?? read?.class ?? null;
  const date = sampled ? ENVELOPE_SAMPLE.date : read?.sweepDate ?? null;
  return (
    <span className="bs-seller-envelope" data-seller-envelope={host} data-envelope-class={value ?? "unprobed"}>
      envelope{" "}
      <strong>{value ? envelopeLabel(value) : "not probed"}</strong>
      {date ? <span className="bs-seller-envelope-date"> · probed {date}</span> : null}
    </span>
  );
}

/**
 * The compatibility line beside the 402 count.
 *
 * It states the sample, the estimate and the date in one sentence, and the population it is about
 * (`census hosts that last answered 402`) so a reader cannot attach it to our own probed sellers.
 * The sentence comes from `envelopeCompatibility()`, so no figure here is typed.
 */
export function EnvelopeCompatibility({ compact = false }: { compact?: boolean }) {
  const line = envelopeCompatibility();
  const sentence = compatibilitySentence(line, (value) => value.toLocaleString("en-US"));
  return (
    <p className={compact ? "bs-envelope-line bs-envelope-line-compact" : "bs-envelope-line"} data-envelope-compatibility>
      <span className="bs-envelope-first">{sentence[0].toUpperCase() + sentence.slice(1)}</span>. The sample is{" "}
      {line.sampled402} of {ENVELOPE_SAMPLE.sample} census hosts that last answered
      402, re-probed once each; the estimate is for all {ENVELOPE_SAMPLE.population.toLocaleString("en-US")} of them,
      not for our own probed sellers. A client that reads the JSON body after a 402 can pay the v1-body sellers; one
      that reads only the header cannot. <Link href="/method">Envelope classes →</Link>
    </p>
  );
}

/** The classes, in the order a reader meets them: the majority shape first, then what it cannot pay. */
const CLASS_MEANINGS: Array<{ value: EnvelopeClass; meaning: string }> = [
  { value: "v2-header", meaning: "the terms are in a base64 PAYMENT-REQUIRED header (x402 v2's shape)" },
  { value: "v1-body-only", meaning: "no header; the terms are the JSON body's accepts[] with x402Version 1" },
  { value: "v1-header", meaning: "a PAYMENT-REQUIRED header that states x402Version 1" },
  { value: "v2-body-only", meaning: "no header; the body carries x402Version 2 accepts[]" },
  { value: "402-no-challenge", meaning: "answered 402 with neither a header nor a body accepts[] - nobody can pay it as probed" },
  { value: "not-402-today", meaning: "did not answer 402 at the probed path on the probe date" },
];

/**
 * The envelope-class section on /method (#1616).
 *
 * It publishes the classes, the sample they come from, and every sampled host that was not a v2
 * header by name - so a reader can open one, and the 1.8% is not a percentage with no faces.
 */
export function EnvelopeSection() {
  const line = envelopeCompatibility();
  const v1Body = v1BodyHosts();
  const noChallenge = noChallengeHosts();
  const tally = ENVELOPE_SAMPLE.tally;
  const not402 = ENVELOPE_SAMPLE.rows.filter((row) => row.envelope === "not-402-today").length;
  return (
    <section className="bs-section" aria-labelledby="envelope-classes" data-envelope-section>
      <h2 id="envelope-classes">The 402 envelope classes: what a client that reads only the header cannot pay</h2>
      <p className="bs-prose">
        A 402 can carry its payment terms in three ways, and they are not interchangeable. We probed{" "}
        {ENVELOPE_SAMPLE.sample.toLocaleString("en-US")} of the {ENVELOPE_SAMPLE.population.toLocaleString("en-US")} census
        hosts that last answered 402 on {ENVELOPE_SAMPLE.date} (one probe each, at the path the census swept), and
        recorded the class of each answer. {compatibilitySentence(line, (value) => value.toLocaleString("en-US"))}.
      </p>
      <EnvelopeCompatibility />
      <dl className="bs-kv" data-envelope-classes>
        {CLASS_MEANINGS.map((entry) => (
          <div key={entry.value} data-envelope-meaning={entry.value}>
            <dt>
              <code>{entry.value}</code>
            </dt>
            <dd>{entry.meaning}</dd>
          </div>
        ))}
      </dl>
      <p className="bs-prose">
        The sample's 402 answers by class: {ENVELOPE_CLASSES_402.filter((value) => (tally[value] ?? 0) > 0)
          .map((value) => `${(tally[value] ?? 0).toLocaleString("en-US")} ${value}`)
          .join(" · ")}{" "}
        · {not402.toLocaleString("en-US")} no longer answered 402 (counted as <code>not-402-today</code>, never as a
        challenge).
      </p>
      <div className="bs-table-wrap">
        <table className="board-table" data-envelope-exceptions>
          <caption className="board-caption">
            Every sampled host that did not send a v2 header: {v1Body.length} v1 body only,{" "}
            {noChallenge.length} with no challenge. Probed {ENVELOPE_SAMPLE.date}.
          </caption>
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col">Probed path</th>
              <th scope="col">Envelope class</th>
              <th scope="col">Payee</th>
            </tr>
          </thead>
          <tbody>
            {[...v1Body, ...noChallenge].map((row) => (
              <tr key={row.host} data-envelope-host={row.host} data-envelope-of-host={row.envelope}>
                <td>
                  <span className="board-seller">{row.host}</span>
                </td>
                <td>
                  <code>
                    {row.method} {row.path}
                  </code>
                </td>
                <td>
                  <strong>{envelopeLabel(row.envelope)}</strong>
                  <span className="bs-seller-envelope-date"> ({row.envelope})</span>
                </td>
                <td>
                  <code className="board-payee-address">{row.payee ?? "none named"}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bs-prose">
        The five v1-body hosts are payable by a client that reads the JSON body after a 402; a client that reads only
        the header sees no challenge. <code>x402-nvidia.vercel.app</code> is not payable by either as probed. This is a
        sample of the census&apos;s 402 hosts, not the whole market, and the estimate is for that population.
      </p>
    </section>
  );
}

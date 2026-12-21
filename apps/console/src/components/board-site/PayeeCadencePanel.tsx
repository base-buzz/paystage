import {
  CADENCE_ARTEFACT,
  PAYER_CADENCE,
  assertPayerCadenceTraceable,
  cadenceClassLabel,
  cadenceForPayee,
  cadenceWindowLabel,
  formatCadenceCount,
  payeeCadenceSentence,
  payerCadenceDefinitionsSentence,
  payerCadenceSummarySentence,
} from "@/lib/payer-cadence";

/** Break the source path at its slashes, and keep the generated filename on one line. */
function CadenceSourcePath() {
  const prefix = CADENCE_ARTEFACT.slice(0, CADENCE_ARTEFACT.lastIndexOf("/") + 1);
  const file = CADENCE_ARTEFACT.slice(CADENCE_ARTEFACT.lastIndexOf("/") + 1);
  return (
    <span className="font-mono" title={CADENCE_ARTEFACT}>
      <span>{prefix}</span>
      <wbr />
      <span style={{ whiteSpace: "nowrap" }}>{file}</span>
    </span>
  );
}

/**
 * #1823 — the payer-cadence class beside a payee's payer count on the 402board payee page.
 *
 * A scheduled fleet is a machine cadence: a fixed hourly interval, equal per-payee counts and
 * one price per payee. Its transfers are counted as calls, not as independent customers. The
 * class comes from R756's 266-sender read over the same 7-day Base window as the payee cohort;
 * a payee outside that read says "not in cadence read", never zero.
 */
export function PayeeCadencePanel({ address }: { address: string }) {
  assertPayerCadenceTraceable();
  const cadence = cadenceForPayee(address);
  const windowLabel = cadenceWindowLabel(PAYER_CADENCE);
  return (
    <section
      className="bs-section"
      style={{ paddingBottom: 4 }}
      aria-labelledby="payer-cadence-heading"
      data-payee-cadence
      data-payer-cadence-payee={address}
      data-payer-cadence-class={cadence?.cadenceClass ?? "not-measured"}
      data-payer-cadence-calls={cadence ? cadence.scheduledCalls : 0}
      data-payer-cadence-window={windowLabel}
    >
      <h2 id="payer-cadence-heading">Payer cadence class</h2>
      <div className="bs-prose">
        {cadence ? (
          <p data-payer-cadence-sentence>
            <strong>{cadenceClassLabel(cadence.cadenceClass)}.</strong> {payeeCadenceSentence(cadence)}. The cadence
            read covers the {formatCadenceCount(PAYER_CADENCE.summary.sendersRead)} uniform multi-seller senders R756
            fetched, not every payer of every seller. A scheduled fleet is a machine cadence — a fixed hourly interval,
            equal per-payee counts and one price per payee — so its transfers are counted as calls, not as independent
            customers.
          </p>
        ) : (
          <p data-payer-cadence-not-measured>
            <strong>Not in the cadence read.</strong> No row in the cadence artifact maps this address: the read covers
            the {formatCadenceCount(PAYER_CADENCE.summary.payeesInCohort)} payees of the 260 organic hostnames, so this
            payee is outside it or no sender in the read paid it. That is not zero demand and not zero payers.
          </p>
        )}
        <p data-payer-cadence-definitions>{payerCadenceDefinitionsSentence(PAYER_CADENCE)}</p>
        <p data-payer-cadence-source>
          {payerCadenceSummarySentence(PAYER_CADENCE)} Source <CadenceSourcePath /> (mirrored from R756&apos;s committed
          log, measured {PAYER_CADENCE.measuredAt}); window {windowLabel}.
        </p>
      </div>
    </section>
  );
}

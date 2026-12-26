import {
  CADENCE_CLASSES,
  CLASS_LABELS,
  MACHINE_CADENCE_SENTENCE,
  PAYER_CADENCE,
  PAYER_CADENCE_MEASURED_ON,
  cadenceBesideCount,
  cadenceHeadline,
  fleetPayees,
  type PayerCadence,
} from "@/lib/payer-cadence";

/**
 * The payer-cadence class beside the payer count (#1823, R756).
 *
 * `Wallets 7d` answers "how many addresses", and a count of addresses reads as a count of
 * customers. R756 measured 197 of 266 uniform multi-seller wallets on an exact hourly grid, and
 * 192 paying two sellers once each per hour for a median 167.2 of 168 hours: a machine cadence.
 * So every payer count on this page gets its class beside it, in calls, and the classes are read
 * from the committed measurement rather than typed here.
 */
export function PayerCadenceFigures({ cadence = PAYER_CADENCE }: { cadence?: PayerCadence }) {
  return (
    <div className="board-facts" data-payer-cadence data-capture={cadence.measured_on}>
      <div data-metric="cadence-headline">
        <dt>Payer cadence</dt>
        <dd data-source="observatory" data-captured-at={cadence.measured_on}>
          <strong>{cadenceHeadline(cadence)}</strong> {MACHINE_CADENCE_SENTENCE}.
        </dd>
      </div>
      <div data-metric="fleet-calls">
        <dt>Scheduled fleet</dt>
        <dd data-source="observatory" data-captured-at={cadence.measured_on}>
          <strong>{cadence.fleet.wallets_paying_both_on_the_grid.toLocaleString("en-US")}</strong> wallets paying both fleet
          payees equally · <strong>{cadence.fleet.calls_to_each.toLocaleString("en-US")} calls</strong> to each ·{" "}
          {cadence.fleet.one_price_per_payee ? "one price per payee" : "price per payee not uniform"} — calls, not{" "}
          {cadence.fleet.wallets_paying_both_on_the_grid.toLocaleString("en-US")} independent customers
        </dd>
      </div>
      {fleetPayees(cadence).map(([address, payee]) => (
        <div key={address} data-metric="payee-cadence" data-payee={address}>
          <dt>{payee.name}</dt>
          <dd data-source="observatory" data-captured-at={cadence.measured_on}>{cadenceBesideCount(payee)}</dd>
        </div>
      ))}
      <p className="board-note" data-payer-cadence-classes>
        {CADENCE_CLASSES.map((cls) => `${CLASS_LABELS[cls]}: ${cadence.classes[cls].wallets.toLocaleString("en-US")} wallets, ${cadence.classes[cls].calls.toLocaleString("en-US")} calls`).join(" · ")}
        {" "}— a pair with too few blocks to judge is unmeasured, never 0.
      </p>
      <p className="board-note" data-payer-cadence-window>
        Window {cadence.window?.fromBlock?.toLocaleString("en-US") ?? "70,103,067"}–
        {cadence.window?.toBlock?.toLocaleString("en-US") ?? "73,127,067"} Base USDC ({cadence.window?.hours ?? 168} hours) ·
        measured {PAYER_CADENCE_MEASURED_ON} from {cadence.source?.file ?? "artefacts/r756/logs.json"} ·{" "}
        <a href={cadence.method_url} rel="noopener noreferrer">
          method
        </a>
      </p>
    </div>
  );
}

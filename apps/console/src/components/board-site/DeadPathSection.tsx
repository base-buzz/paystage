import {
  DEAD_PATH_PROBE,
  deadPathCountSentence,
  deadPathRecoveredSentence,
  deadPathShapeCounts,
  deadPathShapesPhrase,
  type DeadPathProbeRecord,
} from "@/lib/dead-path-probe";

const format = new Intl.NumberFormat("en-US");

/**
 * The 404 class on the method note (#1185 / R348).
 *
 * The dead count is published only with the shapes that produced it: GET, then POST with an empty
 * JSON body, then redirects followed. The recovered payable class and the 405 alive-method-mismatch
 * class sit beside the dead count rather than inside it.
 */
export function DeadPathSection({ record = DEAD_PATH_PROBE }: { record?: DeadPathProbeRecord }) {
  const s = record.summary;
  const shapes = deadPathShapeCounts(record);
  return (
    <section className="bs-section" aria-labelledby="dead-path-probe" data-dead-path-section>
      <h2 id="dead-path-probe">The 404 class: dead paths and the shapes that decided them</h2>
      <div className="bs-prose">
        <p data-dead-path-count>{deadPathCountSentence(record)}</p>
        <p data-dead-path-recovered>{deadPathRecoveredSentence(record)}</p>
      </div>
      <dl className="bs-kv">
        <div data-dead-path-class="dead">
          <dt>Dead on GET and POST</dt>
          <dd>
            <strong data-dead-count>{format.format(s.dead)}</strong> of {format.format(s.recorded)} recorded 404 rows
            stayed 404 on both methods with redirects followed{s.deadSharePct === null ? "" : ` (${s.deadSharePct}%)`}.
          </dd>
        </div>
        <div data-dead-path-class="payable">
          <dt>Payable recovered</dt>
          <dd>
            <strong>{format.format(s.payable)}</strong> answered 402 to one of the shapes —{" "}
            {format.format(s.payableWithBodyPayee)} with a payee in the body,{" "}
            {format.format(s.payableWithoutBodyPayee)} without a body payee;{" "}
            {format.format(s.payableWithHeaderPayee)} carry a payee in the <code>payment-required</code> header (the
            R349 read path). A recovery with no body payee is payable, not yet addressable from the body, and is
            never counted dead.
          </dd>
        </div>
        <div data-dead-path-class="alive-method-mismatch">
          <dt>Alive — method mismatch</dt>
          <dd>
            <strong>{format.format(s.aliveMethodMismatch)}</strong> answered 405 and are recorded as{" "}
            <code>alive-method-mismatch</code>, never as dead.
          </dd>
        </div>
        <div data-dead-path-class="other">
          <dt>Other</dt>
          <dd>
            <strong>{format.format(s.other)}</strong> fell in other classes — an auth wall, a server error, or no
            connection.
          </dd>
        </div>
        <div data-dead-path-shapes>
          <dt>Shapes tried</dt>
          <dd>
            {deadPathShapesPhrase(record)} (final shape per row:{" "}
            {shapes.map(({ shape, count }) => `${shape} ${format.format(count)}`).join(" · ")}).
          </dd>
        </div>
      </dl>
      <p className="bs-prose" data-dead-path-caveat>
        {s.caveat}
      </p>
    </section>
  );
}

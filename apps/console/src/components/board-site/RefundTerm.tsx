import {
  REFUND_DOCUMENT_PATH,
  REFUND_TERM_NOT_PUBLISHED,
  REFUND_TERM_UNSECURED_NOTE,
  refundBasisLabel,
  refundRemedyLabel,
  refundTermSummary,
  refundWindowFromLabel,
  type RefundTerm,
} from "@/lib/refund-terms";

/**
 * The refund convention on a seller card or list row (#1163).
 *
 * A term render exists only for a verified, seller-signed promise. A host with no valid document renders the
 * literal `not published`; the page never prints a blank, and never turns silence into "no refunds". The
 * words are deliberately "seller-published promise — unsecured, no funds held", not "refund verified".
 */
export function RefundTermInline({ term, host }: { term: RefundTerm | null; host: string }) {
  if (!term) {
    return (
      <span className="bs-seller-refund" data-refund-term="not-published" data-refund-host={host}>
        refund: {REFUND_TERM_NOT_PUBLISHED}
      </span>
    );
  }
  return (
    <span
      className="bs-seller-refund bs-seller-refund-published"
      data-refund-term="published"
      data-refund-host={host}
      title={refundTermSummary(term)}
    >
      refund: {refundBasisLabel(term.terms.basis)} · {refundRemedyLabel(term.terms)} · unsecured promise
    </span>
  );
}

export function RefundTermSection({
  term,
  host,
  checkedOn,
}: {
  term: RefundTerm | null;
  host: string;
  checkedOn: string;
}) {
  return (
    <section
      className="bs-section bs-refund-term"
      aria-labelledby="refund-heading"
      data-refund-term={term ? "published" : "not-published"}
      data-refund-host={host}
    >
      <h2 id="refund-heading">Refund term</h2>
      {!term ? (
        <p className="bs-prose">
          Refund term: <strong>{REFUND_TERM_NOT_PUBLISHED}</strong>. Our probe asked{" "}
          <code>https://{host}</code> for <code>{REFUND_DOCUMENT_PATH}</code> on {checkedOn} and found no valid signed
          promise. That means no term was published — it is not a refusal to refund and not a promise to refund.
        </p>
      ) : (
        <>
          <p className="bs-callout bs-refund-callout">
            <strong>Seller-published promise — unsecured, no funds held.</strong> {REFUND_TERM_UNSECURED_NOTE}
          </p>
          <dl className="bs-kv">
            <div>
              <dt>Signed by</dt>
              <dd>
                {term.seller.name}
                {term.seller.jurisdiction ? ` · ${term.seller.jurisdiction}` : ""}
              </dd>
            </div>
            <div>
              <dt>Basis</dt>
              <dd>{refundBasisLabel(term.terms.basis)}</dd>
            </div>
            <div>
              <dt>Claim window</dt>
              <dd>
                {term.terms.window_days} {term.terms.days_type} days from {refundWindowFromLabel(term.terms.window_from)}
              </dd>
            </div>
            <div>
              <dt>Remedy</dt>
              <dd>{refundRemedyLabel(term.terms)}</dd>
            </div>
            <div>
              <dt>Response</dt>
              <dd>
                Acknowledge within {term.obligations.acknowledge_within_days} days · resolve within{" "}
                {term.obligations.resolve_within_days} days · network fee paid by the {term.terms.network_fee}
              </dd>
            </div>
            <div>
              <dt>Claim channel</dt>
              <dd>
                <a href={term.seller.contact} target="_blank" rel="noopener noreferrer">
                  {term.seller.contact}
                </a>{" "}
                · proof limited to {term.terms.proof_required.join(", ")}
              </dd>
            </div>
            <div>
              <dt>Obligations</dt>
              <dd>
                No extra payment to claim · transfer from the named payee · honours prior terms · refund only the
                original payer · single-use claims
              </dd>
            </div>
            <div>
              <dt>Published</dt>
              <dd>
                Promise <code>{term.promiseId}</code> signed {term.issuedAt.slice(0, 10)} ·{" "}
                <a href={term.documentUrl} target="_blank" rel="noopener noreferrer">
                  signed document
                </a>{" "}
                · verified {term.checkedAt.slice(0, 10)} (digest <code>{term.digest.slice(0, 12)}…</code>)
              </dd>
            </div>
          </dl>
          {(term.terms.remedy.type === "credit" || term.terms.remedy.type === "refund_or_credit") ? (
            <p className="bs-prose">
              <strong>What credit means here.</strong> No one holds it: it is a signed, dated, single-use obligation
              of the seller to the original payer, redeemable as an on-chain transfer from the named payee or as an
              offset against a future payment, at the buyer&apos;s choice. It is unsecured and may be worthless if the
              seller does not pay.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

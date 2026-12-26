import { Fragment } from "react";
import SELF_CHECK_DATA from "@/lib/x402-list-self-check.generated.json";
import LIST_DATA from "@/lib/x402-list.generated.json";

/**
 * #1564 / R547 / #1597 / #1613 — PayStage's own read of x402-list's 14 published compliance checks,
 * beside x402-list's directory observation and never a directory grade.
 *
 * Every count, date, id, label, amount, asset, payTo, sha and caveat comes from
 * `x402-list-self-check.generated.json` (the probe's dated capture, read once and never rewritten);
 * this component types no count. x402-list's own record of PayStage comes from its daily capture
 * in `x402-list.generated.json`, attributed, and is shown as ITS field, never merged with ours.
 *
 * The 14 ids/labels are x402-list's `assessment.compliance.checks` (`payload_captured` first,
 * `version_channel_coherent` last). "402 terms unchanged since <date>" is NOT one of the 14: it is a
 * dated statement whose date is `assessment.compliance.staleness.envelope_captured_at`, printed
 * separately and never counted in 14/14.
 */

interface SelfCheckAccept {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  extraName: string | null;
  extraVersion: string | null;
}

interface SelfCheckCheck {
  id: string;
  label: string;
  ok: boolean;
}

interface SelfCheckRoute {
  path: string;
  method: string;
  url: string;
  statusFirst: number;
  statusSecond: number;
  accepts: SelfCheckAccept[];
  checks: SelfCheckCheck[];
  passed: number;
  total: number;
  failed: string[];
  envelopeSha256: string;
  byteIdentical: boolean;
}

interface SelfCheckArtifact {
  schema: string;
  at: string;
  readOn: string;
  method: {
    ids: string[];
    labels: string[];
    termsUnchanged: { statement: string; date: string; dateField: string; isCheck: boolean; countedInChecks: boolean };
  };
  routes: SelfCheckRoute[];
  summary: { routes: number; all14: number; failures: string[]; minPassed: number; termsUnchangedCounted: boolean };
  listing: { read: boolean; listed: boolean; checkedOn: string; url: string; grade: string | null; passed: number | null; total: number | null; line: string; attribution: string };
  termsUnchangedCaveat: string;
  note: string;
}

interface ListArtifact {
  at: string;
  assessments: {
    complianceGrades: Record<string, number>;
    complianceGraded: number;
    complianceGradeA: number;
    complianceGradeASharePct: number;
    complianceEnvelopeChecks: number | null;
    complianceGradeAWithFailedCheck: number;
  };
}

const SELF_CHECK = SELF_CHECK_DATA as unknown as SelfCheckArtifact;
const LIST = LIST_DATA as unknown as ListArtifact;

function readDateLabel(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso ?? "");
  return m ? `${m[1]} ${m[2]} UTC` : String(iso ?? "");
}

/** 6-decimal atomic USDC to dollars, as text: the atomic integer is exact, the dollar figure is its reading. */
function usd(atomic: string): string {
  const value = Number(atomic) / 1e6;
  return `$${value.toFixed(value < 0.01 ? 4 : 2)}`;
}

function breakableUrl(url: string) {
  const parts = url.split(/(?<=\/)/);
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ));
}

export function X402ListSelfCheck() {
  const first = SELF_CHECK.routes[0];
  const readLabel = readDateLabel(SELF_CHECK.at);
  const grades = Object.entries(LIST.assessments.complianceGrades)
    .map(([grade, count]) => `${grade} ${count}`)
    .join(" · ");
  return (
    <section
      className="bs-section x402-list-self-check"
      aria-labelledby="x402-list-self-check-heading"
      data-paystage-x402-list-self-check="true"
    >
      <h2 id="x402-list-self-check-heading">
        Our own x402-list self-check — {SELF_CHECK.summary.routes} routes,{" "}
        {SELF_CHECK.summary.all14 === SELF_CHECK.summary.routes
          ? `${SELF_CHECK.summary.routes} × ${SELF_CHECK.summary.minPassed}/${first.total}`
          : `${SELF_CHECK.summary.all14} of ${SELF_CHECK.summary.routes} passing all ${first.total}`}
      </h2>
      <p className="bs-prose" data-paystage-x402-list-read-date>
        Read <strong>{readLabel}</strong> ({SELF_CHECK.readOn}). {SELF_CHECK.note}
      </p>

      {/* Two different x402-list reads sit here on purpose: the directory snapshot (LIST.at, one dated capture)
          and the live service record for PayStage alone (below, its own read date). Each says which read it is. */}
      <p className="bs-prose" data-x402-list-directory-grade>
        <strong>Beside it, x402-list&apos;s own directory snapshot (captured {LIST.at}):</strong> grades {grades} over{" "}
        {LIST.assessments.complianceGraded} graded services, so A&apos;s share is{" "}
        {LIST.assessments.complianceGradeASharePct}% ({LIST.assessments.complianceGradeA} services), and{" "}
        {LIST.assessments.complianceGradeAWithFailedCheck} A-grade services carry a failed check. Its checklist has{" "}
        {LIST.assessments.complianceEnvelopeChecks ?? "an unpublished number of"} checks. That is x402-list&apos;s field,
        not our grade.
      </p>

      <p className="bs-prose x402-self-listing" data-paystage-x402-list-listing>
        {SELF_CHECK.listing.line} <span className="bs-seller-host">({SELF_CHECK.listing.attribution})</span>
      </p>

      <div className="bs-prose x402-self-labels" data-paystage-x402-list-labels>
        <h3>What x402-list&apos;s {SELF_CHECK.method.labels.length} published checks ask</h3>
        <ol>
          {SELF_CHECK.method.labels.map((label, index) => (
            <li key={SELF_CHECK.method.ids[index] ?? label}>
              <code>{SELF_CHECK.method.ids[index]}</code> {label}
            </li>
          ))}
        </ol>
      </div>

      <div className="board-table-wrap" data-paystage-x402-list-routes>
        <table className="board-table">
          <caption className="board-caption">
            Our seven paid routes against x402-list&apos;s {first.total} published checks (self-check, {readLabel})
          </caption>
          <thead>
            <tr>
              <th scope="col">Route</th>
              <th scope="col">
                Amount (atomic USDC)
                <br />
                scheme / network
              </th>
              <th scope="col">Asset</th>
              <th scope="col">payTo</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {SELF_CHECK.routes.map((route) => {
              const accept = route.accepts[0];
              return (
                <tr key={route.path}>
                  <td>
                    <strong>
                      {route.method} {route.path}
                    </strong>
                    <br />
                    <span className="bs-seller-host">{breakableUrl(route.url)}</span>
                  </td>
                  <td data-route-amount data-label="Amount">
                    {accept.amount} atomic units ({usd(accept.amount)})
                    <br />
                    <span className="bs-seller-host">
                      {accept.scheme} · {accept.network}
                    </span>
                  </td>
                  <td data-route-asset data-label="Asset">
                    <code>{accept.asset}</code>
                    <br />
                    <span className="bs-seller-host">
                      {accept.extraName} v{accept.extraVersion}
                    </span>
                  </td>
                  <td data-route-payto data-label="payTo">
                    <code>{accept.payTo}</code>
                  </td>
                  <td data-route-result data-label="Result">
                    {route.passed}/{route.total} checks
                    <br />
                    <span className="bs-seller-host" title={route.envelopeSha256}>
                      HTTP {route.statusFirst} ×2 · envelope{" "}
                      {route.byteIdentical ? "byte-identical" : "CHANGED"}
                      <br />
                      sha256 prefix {route.envelopeSha256.slice(0, 12)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="bs-prose" data-paystage-x402-list-terms-unchanged data-date={SELF_CHECK.method.termsUnchanged.date}>
        <strong>
          {SELF_CHECK.method.termsUnchanged.statement} {SELF_CHECK.method.termsUnchanged.date}
        </strong>{" "}
        <span className="x402-self-note">
          (printed by x402-list from <code>{SELF_CHECK.method.termsUnchanged.dateField}</code>; that date is its monitor
          capture, not our two same-day calls)
        </span>
      </p>

      <p className="bs-prose" data-paystage-x402-list-caveat>
        {SELF_CHECK.termsUnchangedCaveat}
      </p>
    </section>
  );
}

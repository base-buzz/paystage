import {
  AX1_PARTNER_APPS,
  PARTNER_LIMITS,
  clashPartnerSentence,
  formatPartnerShare,
  otherPartnerSentence,
  partnerWindowUnit,
  payerShare,
  questSentence,
  shortAddress,
  type Ax1PartnerApp,
} from "@/lib/ax1-partner-apps";

/**
 * Clash of Coins as an AX1 Console partner app, on the seller card (#1545).
 *
 * Two payees stay two sellers, and the card says so before it says anything else. What it adds is
 * the payer overlap and the quest that explains it: 449 of 478 Clash payers also pay AX1, against
 * 2.03% for the only other measurable partner. Every number comes from
 * `ax1-partner-apps.generated.json`; the component types none of them.
 */
export function Ax1PartnerAppCard({ app }: { app: Ax1PartnerApp }) {
  const clash = AX1_PARTNER_APPS.apps.find((entry) => entry.name === "Clash of Coins");
  if (app.name !== "Clash of Coins" || !clash) return null;
  const share = payerShare(clash);
  return (
    <section
      className="bs-section bs-partner"
      aria-labelledby="ax1-partner-heading"
      data-ax1-partner-app={clash.name}
      data-partner-payers={clash.payers}
      data-partner-shared-payers={clash.payersAlsoPayingConsole}
      data-partner-share={Number.isFinite(share) ? (share * 100).toFixed(1) : "not measured"}
    >
      <h2 id="ax1-partner-heading">AX1 Console partner app</h2>
      <p className="bs-prose" data-partner-sentence>
        <strong>{clashPartnerSentence()}.</strong>
      </p>
      <p className="bs-prose" data-partner-others>
        {otherPartnerSentence()}
      </p>
      <p className="bs-prose" data-partner-quest>
        {questSentence()}
      </p>
      <dl className="bs-kv bs-partner-kv">
        <div>
          <dt>Payees</dt>
          <dd>
            <span data-partner-console-payee title={AX1_PARTNER_APPS.console.payee}>
              {shortAddress(AX1_PARTNER_APPS.console.payee)}
            </span>{" "}
            AX1 Console vs{" "}
            <span data-partner-app-payee title={clash.payees[0]}>
              {shortAddress(clash.payees[0])}
            </span>{" "}
            {clash.operator} — different addresses, different operators
          </dd>
        </div>
        <div>
          <dt>Payer overlap</dt>
          <dd data-partner-overlap-figure>
            {clash.payersAlsoPayingConsole} of {clash.payers} Clash payers ({formatPartnerShare(share)}) also paid the
            AX1 Console · {AX1_PARTNER_APPS.console.payersAlsoPayingClash} of {AX1_PARTNER_APPS.console.payers} AX1 payers
            also paid Clash
          </dd>
        </div>
        <div>
          <dt>Window</dt>
          <dd data-partner-window>
            {AX1_PARTNER_APPS.window.label} · {AX1_PARTNER_APPS.window.chain} only · {AX1_PARTNER_APPS.window.asset}{" "}
            transfers ·{" "}
            <span className="bs-partner-window-time">{AX1_PARTNER_APPS.window.fromAt}</span> →{" "}
            <span className="bs-partner-window-time">{AX1_PARTNER_APPS.window.toAt}</span>. {partnerWindowUnit()}
          </dd>
        </div>
      </dl>
      <ul className="bs-partner-limits">
        {PARTNER_LIMITS.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
      <p className="bs-prose bs-partner-source">
        Copied from{" "}
        {AX1_PARTNER_APPS.source.map((entry, index) => (
          <span key={entry.path}>
            {index > 0 ? " · " : ""}
            <code>{entry.path.split("/").slice(-1)[0]}</code> ({entry.at}, sha256 {entry.sha256.slice(0, 12)})
          </span>
        ))}
        . The partner list is quoted from{" "}
        <a href={AX1_PARTNER_APPS.console.partnerListSource} target="_blank" rel="noopener noreferrer">
          {AX1_PARTNER_APPS.console.partnerListSource}
        </a>{" "}
        (read {AX1_PARTNER_APPS.console.partnerListReadAt}): &ldquo;{AX1_PARTNER_APPS.console.partnerListQuote}&rdquo;.
      </p>
    </section>
  );
}

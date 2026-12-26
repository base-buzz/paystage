import {
  PAYEE_SPLIT_NOTICE,
  PAYEE_SPLIT_RULE,
  addressIncomeSentence,
  formatPayeeSplitCount,
  formatPayeeSplitUsd,
  measuredPayeeSentence,
  payeeSplitFor,
  reportOnlyCount,
  shortPayee,
  type PayeeSplitHost,
  type PayeeSplitPayee,
} from "@/lib/payee-split";

/**
 * #1835 — the own vs shared payee columns on `/host/<hostname>`.
 *
 * Two columns: own payees (named in the host's own 402, with their chain count) and shared
 * payees (attributed through another host, with the hosts that name each address and the
 * address's income stated once). The sender-overlap line is the measured moonbeam window.
 * A shared address's figure is never multiplied by the hosts that quote it.
 */
function PayeeRow({ entry, shared = false }: { entry: PayeeSplitPayee; shared?: boolean }) {
  return (
    <li className="bs-payee-row" data-payee-split={shared ? "shared" : "own"} data-payee={entry.address}>
      <code className="bs-code-inline bs-payee-addr" title={entry.address}>
        {shortPayee(entry.display ?? entry.address)}
      </code>
      <span className="bs-payee-chains" data-payee-split-chain-count={entry.chainCount}>
        {formatPayeeSplitCount(entry.chainCount)} chain{entry.chainCount === 1 ? "" : "s"}
      </span>
      {shared ? (
        <>
          <span className="bs-payee-peer" data-payee-split-peers={entry.otherHosts?.length ?? 0}>
            {entry.otherHosts?.length ? `also named by ${entry.otherHosts.join(", ")}` : "named by no other host"}
          </span>
          <span className="bs-payee-income" data-payee-split-once>
            {addressIncomeSentence(entry.address)}
          </span>
        </>
      ) : null}
    </li>
  );
}

function Column({
  title,
  sub,
  entries,
  shared = false,
  marker,
  empty,
}: {
  title: string;
  sub: string;
  entries: PayeeSplitPayee[];
  shared?: boolean;
  marker: string;
  empty: string;
}) {
  return (
    <article className="bs-payee-column" data-payee-split-column={marker}>
      <h3>{title}</h3>
      <p className="bs-payee-sub">{sub}</p>
      {entries.length === 0 ? (
        <p className="bs-payee-empty">{empty}</p>
      ) : (
        <ul className="bs-payee-list">
          {entries.map((entry) => (
            <PayeeRow key={`${entry.address} ${entry.networks.join(",")}`} entry={entry} shared={shared} />
          ))}
        </ul>
      )}
    </article>
  );
}

export function HostPayeeSplitPanel({ host }: { host: string }) {
  const split: PayeeSplitHost | null = payeeSplitFor(host);
  if (!split) return null;
  const reportOnly = reportOnlyCount(split);
  return (
    <section className="bs-section bs-host-payee-split" aria-labelledby="host-payee-split-heading" data-host-payee-split={split.host}>
      <div className="board-section-head">
        <h2 id="host-payee-split-heading">Own vs shared payees</h2>
        <span className="bs-payee-badge" data-payee-split-rule>
          own = named in its 402 · shared = attributed through another host
        </span>
      </div>

      <p className="bs-callout" data-payee-split-notice>
        <strong>{PAYEE_SPLIT_HEADLINE(split)}</strong> {PAYEE_SPLIT_NOTICE}
      </p>

      <div className="bs-payee-columns">
        <Column
          title="Own payees"
          sub={`named in its 402 · ${formatPayeeSplitCount(split.own.length)} address${split.own.length === 1 ? "" : "es"}`}
          entries={split.own}
          marker="own"
          empty="Its 402 challenge names no payee we could read."
        />
        <Column
          title="Shared payees"
          sub={`attributed via another host · ${formatPayeeSplitCount(split.shared.length)} address${split.shared.length === 1 ? "" : "es"}`}
          entries={split.shared}
          shared
          marker="shared"
          empty="No address on its report is named by another host."
        />
      </div>

      {split.unconfirmed.length > 0 ? (
        <p className="bs-prose" data-payee-split-unconfirmed>
          <strong>Named by no host yet:</strong>{" "}
          {split.unconfirmed.map((entry) => `${shortPayee(entry.address)} (${entry.networks.join(", ") || "network unstated"})`).join(", ")}.
          An address no host names is neither own nor shared, and it is never counted as this host&rsquo;s own.
        </p>
      ) : null}

      <div className="bs-payee-overlap" data-payee-split-overlap>
        <h3>Senders on the two Base payees &mdash; one verified 7-day window</h3>
        <p className="bs-payee-note">{measuredPayeeSentence()}</p>
        <p className="bs-payee-note">A sender is a wallet; overlap is wallet overlap, not a buyer or a person.</p>
      </div>

      {reportOnly !== null && reportOnly > 0 ? (
        <p className="bs-prose" data-payee-split-report-only={reportOnly}>
          Its report carries <strong>{formatPayeeSplitCount(reportOnly)}</strong> address{reportOnly === 1 ? "" : "es"} its own 402 does
          not name. Those are attributed through the shared payee set or another host &mdash; not this host&rsquo;s own volume.
        </p>
      ) : null}

      <p className="bs-prose" data-payee-split-rule>
        {PAYEE_SPLIT_RULE}
      </p>
    </section>
  );
}

function PAYEE_SPLIT_HEADLINE(split: PayeeSplitHost): string {
  const report = split.reportPayoutAddresses === null ? "an unrecorded number of" : formatPayeeSplitCount(split.reportPayoutAddresses);
  return `Its report credits ${report} payout addresses; its own 402 names ${formatPayeeSplitCount(split.challengePayees)}.`;
}

/** The address-level table, for the payee page: one row per address, income once. */
export function PayeeSplitAddressTable({ addresses }: { addresses: { address: string; income7dUsd: number | null }[] }) {
  if (addresses.length === 0) return null;
  return (
    <table className="board-table" data-payee-split-address-table>
      <thead>
        <tr>
          <th scope="col">Address</th>
          <th scope="col">Income, once</th>
        </tr>
      </thead>
      <tbody>
        {addresses.map((entry) => (
          <tr key={entry.address}>
            <td>
              <code className="bs-code-inline">{shortPayee(entry.address)}</code>
            </td>
            <td className="board-num">{entry.income7dUsd === null ? "no figure" : `$${formatPayeeSplitUsd(entry.income7dUsd)}`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

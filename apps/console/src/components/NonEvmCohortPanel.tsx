import {
  NON_EVM_COHORT,
  NON_EVM_COHORT_RULE,
  assertNonEvmCohort,
  cohortHeadlineSentence,
  cohortHostsForSolanaPayee,
  cohortPayeeBreakdownSentence,
  cohortPayeeProvenanceSentence,
  cohortPayeeRow,
  cohortPayeeSharingLabel,
  cohortPayees,
  cohortProvenanceSentence,
  cohortStatusSentence,
  formatCohortCount,
  type CohortPayeeRow,
  type NonEvmCohortRecord,
} from "@/lib/non-evm-cohort";

function payeeRowFlags(row: CohortPayeeRow): string {
  const flags = [cohortPayeeSharingLabel(row)];
  flags.push(row.newToSweepMap ? "new to the 12-16 sweep map" : "in the 12-16 sweep map");
  return flags.join(" · ");
}

/**
 * R588 / #1621 — the corrected EVM coverage of the 126 Solana-first hosts.
 *
 * The page reads every figure from the generated record; the sentence under the heading is the
 * corrected cohort line, not the earlier 19-of-20 sample. The 55 EVM payees, the 50 new to the
 * 12-16 sweep map, the 2 shared with outside hosts and the 8 shared inside the cohort (25 hosts)
 * are all listed by name.
 */
export function NonEvmCohortPanel({ record = NON_EVM_COHORT }: { record?: NonEvmCohortRecord }) {
  assertNonEvmCohort(record);
  const payees = cohortPayees(record);
  const date = record.measured_at?.slice(0, 10) ?? "2026-12-18";
  return (
    <section
      id="non-evm-cohort"
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      data-non-evm-cohort
      data-non-evm-measured={record.measured_at}
      data-non-evm-hosts={record.counts.hosts}
      data-non-evm-hosts-evm={record.counts.hostsAlsoEVM}
      data-non-evm-payees={record.counts.evmPayees}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        R588 · non-EVM cohort · measured {date}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The EVM payees behind the {formatCohortCount(record.counts.hosts)} Solana-first hosts
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-evm-headline>
        <strong>{cohortHeadlineSentence(record)}</strong>
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-evm-breakdown>
        {cohortPayeeBreakdownSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-evm-status>
        {cohortStatusSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-non-evm-rule>
        {NON_EVM_COHORT_RULE}
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 rounded border border-amber-600/30 bg-amber-500/[0.08] p-4" data-non-evm-shared-outside>
          <h3 className="text-sm font-bold text-ink">
            {formatCohortCount(record.counts.evmPayeesSharedOutside)} shared with outside hosts
          </h3>
          <ul className="mt-2 space-y-3">
            {record.sharedOutside.map((entry) => (
              <li key={entry.payee} data-non-evm-shared-outside-payee={entry.payee}>
                <p className="font-mono text-[11px] leading-snug text-ink" title={entry.payee}>
                  {entry.payee}
                </p>
                <p className="mt-1 text-xs leading-snug text-ink/70">
                  In the cohort: {entry.cohortHosts.join(", ")}. Outside hosts: {entry.outsideHosts.join(", ")}.
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-snug text-ink/60">
            Shared payees are never attributed to one Solana-first host.
          </p>
        </div>

        <div className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-non-evm-shared-within>
          <h3 className="text-sm font-bold text-ink">
            {formatCohortCount(record.counts.evmPayeesSharedWithin)} shared inside the cohort (
            {formatCohortCount(record.counts.hostsOnSharedWithin)} hosts)
          </h3>
          <ul className="mt-2 space-y-3">
            {record.sharedWithinCohort.map((entry) => (
              <li key={entry.payee} data-non-evm-shared-within-payee={entry.payee}>
                <p className="font-mono text-[11px] leading-snug text-ink" title={entry.payee}>
                  {entry.payee}
                </p>
                <p className="mt-1 text-xs leading-snug text-ink/70">
                  {formatCohortCount(entry.hostCount)} hosts: {entry.hosts.join(", ")}.
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <details className="mt-4" data-non-evm-all-payees open>
        <summary className="cursor-pointer text-sm font-semibold text-ink">
          All {formatCohortCount(record.counts.evmPayees)} EVM payees, including the {formatCohortCount(record.counts.evmPayeesNewToSweepMap)} new to the 12-16 sweep map (full list)
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="text-ink/55">
                <th className="py-2 pr-3 font-normal">EVM payee</th>
                <th className="py-2 pr-3 font-normal">Hosts in the cohort</th>
                <th className="py-2 pr-3 font-normal">Sharing</th>
                <th className="py-2 font-normal">12-16 sweep map</th>
              </tr>
            </thead>
            <tbody>
              {payees.map((row) => (
                <tr
                  key={row.payee}
                  className="border-t border-ink/10"
                  data-non-evm-payee-row={row.payee}
                  data-non-evm-shared={row.shared ?? "none"}
                  data-non-evm-new={row.newToSweepMap ? "true" : "false"}
                >
                  <td className="py-2 pr-3 font-mono" title={row.payee}>
                    {row.payee}
                  </td>
                  <td className="py-2 pr-3" title={row.hosts.join(", ")}>
                    {row.hosts.join(", ")}
                  </td>
                  <td className="py-2 pr-3">{cohortPayeeSharingLabel(row)}</td>
                  <td className="py-2">{row.newToSweepMap ? "new" : "in map"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/50" data-non-evm-provenance>
        {cohortProvenanceSentence(record)}
      </p>
    </section>
  );
}

/**
 * The payee-page line for a cohort EVM payee or a Solana-first payee.
 *
 * A Solana-first payee's page names the EVM accept that sits behind it on the same host; an EVM
 * payee's page names the Solana-first hosts that advertise it. In both cases the raw accepts are
 * read through `recordedPayeesFromAccepts`, so a Solana-first/EVM-second array keeps both payees.
 */
export function NonEvmCohortPayeeLine({
  address,
  record = NON_EVM_COHORT,
}: {
  address: string;
  record?: NonEvmCohortRecord;
}) {
  assertNonEvmCohort(record);
  const evmRow = cohortPayeeRow(address, record);
  if (evmRow) {
    return (
      <p
        className="bs-callout"
        data-non-evm-cohort-payee={evmRow.payee}
        data-non-evm-shared={evmRow.shared ?? "none"}
      >
        <strong>
          One of the {formatCohortCount(record.counts.evmPayees)} EVM payees behind the{" "}
          {formatCohortCount(record.counts.hosts)} Solana-first hosts.
        </strong>{" "}
        Advertised at {formatCohortCount(evmRow.hosts.length)} host{evmRow.hosts.length === 1 ? "" : "s"}:{" "}
        {evmRow.hosts.join(", ")}. {cohortPayeeSharingLabel(evmRow)}.{" "}
        {evmRow.shared
          ? "Its volume is never attributed to a single Solana-first host."
          : "It is advertised by one host in this read."}{" "}
        {cohortPayeeProvenanceSentence(evmRow, record)}
      </p>
    );
  }

  const solana = cohortHostsForSolanaPayee(address, record);
  if (solana.evmHosts.length === 0) return null;
  return (
    <p className="bs-callout" data-non-evm-solana-payee={address}>
      <strong>
        {formatCohortCount(solana.evmHosts.length)} of the {solana.hosts.length} host
        {solana.hosts.length === 1 ? "" : "s"} that name this Solana-first payee also advertise an EVM payee behind it.
      </strong>{" "}
      {solana.evmHosts
        .map((host) => `${host.host} → ${host.evmPayees.join(", ")}`)
        .join("; ")}
      . The Solana accept is not the only one recorded. {cohortProvenanceSentence(record)}
    </p>
  );
}

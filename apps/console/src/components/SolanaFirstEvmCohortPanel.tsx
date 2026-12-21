import {
  SOLANA_FIRST_EVM_COHORT,
  SOLANA_FIRST_EVM_COHORT_RULE,
  assertNotX402Volume,
  assertSolanaFirstEvmCohort,
  cohortCollectionSentence,
  cohortHeadlineSentence,
  cohortPayeeAttribution,
  cohortPayeeRow,
  cohortPayeeVolumeSentence,
  dedicatedPriceMatchSentence,
  dedicatedSharedSentence,
  formatCohortCount,
  formatCohortUsd,
  sharedPayeeSentence,
  type SolanaFirstEvmCohort,
} from "@/lib/solana-first-evm-cohort";

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** One headline card for a volume split, with the caveat beside the number. */
function SplitCard({
  label,
  active,
  payees,
  transfers,
  usdc,
  caveat,
  tone,
}: {
  label: string;
  active: number;
  payees: number;
  transfers: number;
  usdc: number;
  caveat: string;
  tone: "dedicated" | "shared";
}) {
  return (
    <div
      className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4"
      data-solana-first-split={tone}
      data-solana-first-payees={payees}
      data-solana-first-active={active}
      data-solana-first-transfers={transfers}
      data-solana-first-usdc={usdc}
    >
      <p className="text-xs uppercase tracking-wide text-ink/50">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink" style={{ overflowWrap: "anywhere" }}>
        {formatCohortCount(active)} active
      </p>
      <p className="mt-1 text-sm font-semibold text-ink">
        {formatCohortCount(payees)} payees · {formatCohortCount(transfers)} transfers · {formatCohortUsd(usdc)} USDC
      </p>
      <p className="mt-1 text-xs leading-snug text-ink/65" data-solana-first-split-caveat={tone}>
        {caveat}
      </p>
    </div>
  );
}

/** The non-EVM cohort line on the payee view and the wallet page (#1643). */
export function SolanaFirstEvmCohortPanel({
  record = SOLANA_FIRST_EVM_COHORT,
}: {
  record?: SolanaFirstEvmCohort;
}) {
  assertSolanaFirstEvmCohort(record);
  const match = record.dedicated.price_match;
  const priceSentence = assertNotX402Volume(dedicatedPriceMatchSentence(record));
  const sharedRows = record.shared.payees_list;

  return (
    <section
      id="solana-first-evm-cohort"
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      data-solana-first-evm-cohort
      data-solana-first-measured={record.measured_at}
      data-solana-first-payees={record.payees.total}
      data-solana-first-active={record.payees.active}
      data-solana-first-transfers={record.payees.transfers}
      data-solana-first-usdc={record.payees.usdc}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        R604 / R588 / R631 · Solana-first hosts&apos; EVM payees · measured {record.measured_at.slice(0, 10)}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The EVM payees behind the {formatCohortCount(record.hosts.solana_first)} Solana-first hosts
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-solana-first-headline>
        <strong>{cohortHeadlineSentence(record)}</strong>
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-solana-first-collection>
        {cohortCollectionSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-solana-first-rule>
        {SOLANA_FIRST_EVM_COHORT_RULE}
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2" data-solana-first-splits>
        <SplitCard
          label="dedicated payees"
          tone="dedicated"
          active={record.dedicated.active}
          payees={record.dedicated.payees}
          transfers={record.dedicated.transfers}
          usdc={record.dedicated.usdc}
          caveat="Each payee here belongs to one host; its advertised-price match is a separate check, below."
        />
        <SplitCard
          label="shared payees"
          tone="shared"
          active={record.shared.active}
          payees={record.shared.payees}
          transfers={record.shared.transfers}
          usdc={record.shared.usdc}
          caveat="Not attributed to any single Solana-first host — the address is used by two or more hosts."
        />
      </div>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-solana-first-split-sentence>
        {dedicatedSharedSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-solana-first-shared-sentence>
        {sharedPayeeSentence(record)}
      </p>

      <div
        className="mt-4 rounded border border-amber-600/30 bg-amber-500/[0.08] p-4"
        data-solana-first-price-match
      >
        <h3 className="text-sm font-bold text-ink">Dedicated volume is not x402 at advertised prices</h3>
        <p className="mt-1 max-w-4xl text-sm leading-relaxed text-ink/75" data-solana-first-price-sentence>
          {priceSentence}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          {([
            ["recorded-path", match.recorded_path],
            ["any advertised", match.any_advertised],
            ["unmatched", match.unmatched],
            ["three outliers", match.outliers],
          ] as const).map(([label, counts]) => (
            <div
              key={label}
              className="min-w-0 rounded border border-ink/10 bg-ink/[0.03] p-3"
              data-solana-first-price-class={label}
              data-solana-first-price-transfers={counts.transfers}
              data-solana-first-price-usdc={counts.usdc}
            >
              <p className="text-[11px] uppercase tracking-wide text-ink/50">{label}</p>
              <p className="mt-1 text-sm font-bold tabular-nums text-ink" style={{ overflowWrap: "anywhere" }}>
                {formatCohortCount(counts.transfers)} / {formatCohortUsd(counts.usdc, label === "three outliers" ? 0 : 3)}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/65" data-solana-first-price-outliers>
          {match.outliers.transfers_list
            .map((row) => `${row.host} ${formatCohortUsd(row.usdc, 0)} USDC${row.advertised_usd === null ? "" : ` vs ${row.advertised_usd} advertised`}`)
            .join(" · ")}
        </p>
      </div>

      <div className="mt-4" data-solana-first-shared-list>
        <h3 className="text-sm font-bold text-ink">The 10 shared payees — never one host&apos;s volume</h3>
        <ul className="mt-2 space-y-2">
          {sharedRows.map((row) => (
            <li
              key={row.payee}
              className="min-w-0 rounded border border-ink/10 bg-ink/[0.02] p-3"
              data-solana-first-shared-payee={row.payee}
              data-solana-first-shared="true"
            >
              <p className="text-sm font-semibold text-ink">
                {row.label ?? shortAddress(row.payee)}{" "}
                <span className="text-xs font-normal text-ink/55">
                  {formatCohortCount(row.transfers)} transfers / {formatCohortUsd(row.usdc)} USDC
                </span>
              </p>
              <p className="mt-1 text-xs leading-snug text-ink/65">
                shared payee — not attributable to one host · candidate hosts: {row.candidate_hosts.join(", ")}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <details className="mt-4" data-solana-first-all-payees>
        <summary className="cursor-pointer text-sm font-semibold text-ink">
          All {formatCohortCount(record.payees.total)} payees with last Base-USDC transfer and 7-day volume
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="text-ink/55">
                <th className="py-2 pr-3 font-normal">payee</th>
                <th className="py-2 pr-3 font-normal">attribution</th>
                <th className="py-2 pr-3 font-normal">7-day Base USDC</th>
                <th className="py-2 font-normal">last seen</th>
              </tr>
            </thead>
            <tbody>
              {record.payees_list.map((row) => (
                <tr
                  key={row.payee}
                  className="border-t border-ink/10"
                  data-solana-first-payee-row={row.payee}
                  data-solana-first-shared={row.shared ? "true" : "false"}
                >
                  <td className="py-2 pr-3 font-mono" title={row.payee}>
                    {shortAddress(row.payee)}
                  </td>
                  <td className="py-2 pr-3">{cohortPayeeAttribution(row)}</td>
                  <td className="py-2 pr-3 tabular-nums">{cohortPayeeVolumeSentence(row)}</td>
                  <td className="py-2">{row.last_seen ?? "none in window"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/50">
        Derived from R604 (Base USDC, 7 days to 2026-12-18 14:22 UTC), R588 (the 126 Solana-first hosts and their EVM
        accepts), R631 (dedicated advertised-price match) and R652 (three outliers). A price match is a necessary
        condition, not proof the payment used x402; shared payees are never attributed to one host.
      </p>
    </section>
  );
}

/** One payee's line on its 402board page; shared payees carry the caveat in the same sentence. */
export function SolanaFirstEvmPayeeLine({ address }: { address: string }) {
  const row = cohortPayeeRow(address);
  if (!row) return null;
  return (
    <p
      className="bs-callout"
      data-solana-first-evm-payee={row.payee}
      data-solana-first-shared={row.shared ? "true" : "false"}
    >
      <strong>One of the {SOLANA_FIRST_EVM_COHORT.payees.total} EVM payees behind the 126 Solana-first hosts.</strong>{" "}
      {cohortPayeeAttribution(row)} · {cohortPayeeVolumeSentence(row)}.{" "}
      {row.shared
        ? "Its volume is never attributed to a single Solana-first host."
        : "Dedicated to this host; whether the transfers are x402 at advertised prices is a separate check."}
    </p>
  );
}

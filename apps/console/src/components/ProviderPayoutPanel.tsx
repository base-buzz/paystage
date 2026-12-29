import {
  PROVIDER_PAYOUTS,
  PROVIDER_PAYOUT_RULE,
  formatPayoutCount,
  formatPayoutUsd,
  sharedPayoutGroupSentence,
  shortPayoutAddress,
  sharedPayoutSummarySentence,
  type SharedPayoutGroup,
} from "@/lib/market-provider-payouts";

function GroupCard({ group }: { group: SharedPayoutGroup }) {
  const days = group.incomeOnBase.days;
  return (
    <article
      className="mt-4 rounded border border-ink/15 bg-ink/[0.02] p-3 sm:p-4"
      data-shared-payout-group={group.hosts.join(",")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 break-words text-base font-bold tracking-tight text-ink">{group.hosts.join(" + ")}</h3>
        <p className="shrink-0 text-sm font-semibold tabular-nums text-deep" data-shared-payout-income-once>
          counted once {formatPayoutUsd(group.incomeOnceUsd)}
        </p>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-ink/65 text-pretty">{sharedPayoutGroupSentence(group)}</p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink/65">
        {group.hosts.map((host) => (
          <li key={host} className="min-w-0 break-all" data-shared-payout-host={host} data-payout-address-shared="true">
            <code className="text-ink/80">{host}</code>{" "}
            <span className="whitespace-nowrap font-medium text-ink">payoutAddressShared: true</span>
          </li>
        ))}
      </ul>
      <div className="mt-2" data-shared-payout-addresses>
        <p className="text-[11px] leading-snug text-ink/65">shared addresses</p>
        <ul className="mt-0.5 space-y-0.5 font-mono text-[11px] leading-relaxed text-ink/65">
          {group.sharedAddresses.map((address) => (
            <li key={address} className="whitespace-nowrap" title={address}>
              {shortPayoutAddress(address)}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-3 overflow-hidden rounded border border-ink/10 p-2 sm:p-0">
        <table className="w-full border-collapse text-[10px] sm:text-sm">
          <caption className="px-2 pb-1 pt-2 text-left text-[11px] leading-snug text-ink/65 sm:px-3 sm:text-xs">
            incomeOnBase.days · Base USDC per day{group.representativeHost ? ` (${group.representativeHost})` : ""}
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th scope="col" className="whitespace-nowrap px-2 py-1.5 font-normal sm:px-3">day</th>
              <th scope="col" className="whitespace-nowrap px-2 py-1.5 pr-3 text-right font-normal sm:px-3">transfers</th>
              <th scope="col" className="whitespace-nowrap px-2 py-1.5 pr-3 text-right font-normal sm:px-3">USDC</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {days.map((day) => (
              <tr key={day.day} className="border-t border-ink/10" data-income-on-base-day={day.day}>
                <td className="whitespace-nowrap px-2 py-1 tabular-nums sm:px-3">{day.day}</td>
                <td className="whitespace-nowrap px-2 py-1 pr-3 text-right tabular-nums sm:px-3" data-income-on-base-transfers={day.transfers}>
                  {formatPayoutCount(day.transfers)}
                </td>
                <td className="whitespace-nowrap px-2 py-1 pr-3 text-right tabular-nums sm:px-3" data-income-on-base-usdc={day.usdc}>
                  {formatPayoutUsd(day.usdc)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

/**
 * The provider-report payout-set section on `/market/payees` (#1798).
 *
 * Every number comes from `provider-payouts.generated.json`, which `scripts/gen-provider-payouts.mjs`
 * re-derives from the committed provider-report capture. It replaces the inconsistent upstream
 * `payoutAddressShared` boolean with the overlap of the actual payout address sets, counts the shared
 * payee set once in the income total, and prints `incomeOnBase.days` (transfers + USDC) beside the income.
 */
export function ProviderPayoutPanel({ record = PROVIDER_PAYOUTS }: { record?: typeof PROVIDER_PAYOUTS }) {
  const groups = record.sharedGroups.slice(0, 10);
  return (
    <section
      id="shared-payout-sets"
      className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5"
      data-provider-payouts
      data-provider-payouts-captured={record.capturedAt ?? undefined}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">Provider report · actual payout sets</p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink" data-provider-payouts-headline>
        Shared payee sets are flagged and counted once, with daily Base income beside them
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-provider-payouts-summary>
        {sharedPayoutSummarySentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/65 text-pretty" data-provider-payouts-source>
        Captured {record.capturedAt ? record.capturedAt.slice(0, 10) : "an unstated date"} from{" "}
        <span title={record.source?.operation ?? undefined}>the observatory provider report</span>;{" "}
        {record.source?.selection ?? "the payout address set and daily Base series are the report's fields"}.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3" data-provider-payouts-figures>
        <div className="rounded border border-ink/10 bg-ink/[0.03] p-3">
          <p className="text-xs tracking-wide text-ink/60">payoutAddressShared: true</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink" data-provider-payouts-shared-hosts>
            {formatPayoutCount(record.payoutAddressShared.derivedHosts)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-ink/65">
            of {formatPayoutCount(record.population.captured)} captured host{record.population.captured === 1 ? "" : "s"} ·{" "}
            {formatPayoutCount(record.payoutAddressShared.mismatchCount)} upstream flag
            {record.payoutAddressShared.mismatchCount === 1 ? "" : "s"} corrected
            {record.payoutAddressShared.mismatches.length > 0
              ? ` (${record.payoutAddressShared.mismatches.map((row) => row.host).join(", ")})`
              : ""}
          </p>
        </div>
        <div className="rounded border border-ink/10 bg-ink/[0.03] p-3">
          <p className="text-xs uppercase tracking-wide text-ink/60">income summed over hosts</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink/60" data-provider-payouts-raw-income>
            {formatPayoutUsd(record.incomeTotals.rawHostIncomeUsd)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-ink/65">before dedupe: each host repeats the shared payee</p>
        </div>
        <div className="rounded border border-ink/10 bg-ink/[0.03] p-3">
          <p className="text-xs uppercase tracking-wide text-ink/60">counted once per shared set</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-ink" data-provider-payouts-deduped-income>
            {formatPayoutUsd(record.incomeTotals.dedupedIncomeUsd)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-ink/65">
            {formatPayoutUsd(record.incomeTotals.duplicateIncomeUsd)} duplicate removed
          </p>
        </div>
      </div>
      {groups.map((group) => (
        <GroupCard key={group.payoutSetKey} group={group} />
      ))}
      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/65" data-provider-payouts-rule>
        {PROVIDER_PAYOUT_RULE} Daily USDC is the report&apos;s &ldquo;all USDC received by the payout address on
        Base, whatever the source&rdquo; series, not x402-only revenue.
      </p>
    </section>
  );
}

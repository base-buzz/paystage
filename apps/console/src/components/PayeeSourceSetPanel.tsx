import { SharedRecipientUnattributedNotice } from "@/components/SharedRecipientAttribution";
import {
  PAYEE_SOURCE_LIMITS,
  PAYEE_SOURCE_SETS,
  hostSourceSentence,
  payeeSourceProvenanceSentence,
  reportOnlySentence,
  shortPayee,
  treasuryCaveatSentence,
  x402ShareCaveatSentence,
  type PayeeSourceHost,
} from "@/lib/market-payee-source-sets";
import {
  SELLER_ATTRIBUTION_NOT_KEY,
  SELLER_ATTRIBUTION_RULE,
  isEvmBaseAddress,
} from "@/lib/market-transfer-attribution";

const CLASS_LABEL: Record<"shared" | "per-route" | "unconfirmed", string> = {
  shared: "shared set",
  "per-route": "per-route payee",
  unconfirmed: "unconfirmed",
};

function EntryList({ entries, empty }: { entries: { address: string; network: string; accepts: number }[]; empty: string }) {
  if (entries.length === 0) return <p className="mt-1 text-xs leading-snug text-ink/50">{empty}</p>;
  return (
    <ul className="mt-1 space-y-1 text-xs">
      {entries.map((entry) => (
        <li key={`${entry.address}\u0000${entry.network}`} className="min-w-0" style={{ overflowWrap: "anywhere" }}>
          <code className="font-mono text-[11px] text-ink/80" title={entry.address}>
            {shortPayee(entry.address)}
          </code>{" "}
          <span className="text-ink/50">{entry.network}</span>
          {entry.accepts > 1 ? <span className="text-ink/40"> ×{entry.accepts}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function HostCard({ row }: { row: PayeeSourceHost }) {
  const tone = !row.challengeRead
    ? "border-ink/20 bg-ink/[0.03]"
    : row.reportOnlyCount > 0 || row.challengeOnlyCount > 0
      ? "border-amber-600/40 bg-amber-500/[0.06]"
      : "border-ink/15 bg-ink/[0.03]";
  return (
    <article className={`min-w-0 rounded border p-4 ${tone}`} data-payee-source-host={row.host} data-payee-source-agrees={row.agrees}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-mono text-sm font-bold text-ink" style={{ overflowWrap: "anywhere" }}>
          {row.host}
        </h3>
        <span className="shrink-0 rounded-full border border-ink/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink/60">
          {!row.challengeRead ? "challenge unread" : row.reportOnlyCount > 0 || row.challengeOnlyCount > 0 ? "sources differ" : "same set"}
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink/70" data-payee-source-headline>
        {hostSourceSentence(row)}
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0" data-payee-source-challenge={row.host}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/50">
            challenge payTo · {row.challengeCount}
          </p>
          {row.challengeRead ? (
            <EntryList entries={row.challenge} empty="none" />
          ) : (
            <p className="mt-1 text-xs leading-snug text-ink/50">
              {row.challengeStatus === 400 ? "probe returned 400" : (row.challengeUnreadReason ?? "not read")}
            </p>
          )}
        </div>
        <div className="min-w-0" data-payee-source-report={row.host}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/50">
            report payoutAddresses · {row.reportCount}
          </p>
          <EntryList entries={row.report} empty="none" />
        </div>
      </div>

      {row.reportOnlyCount > 0 ? (
        <div className="mt-3 min-w-0 rounded border border-amber-600/30 bg-amber-500/[0.08] p-3" data-payee-source-report-only={row.host}>
          <p className="text-xs font-bold text-ink">
            {row.reportOnlyCount} report-only · {reportOnlySentence(row).replace(`${row.host}: ${row.reportOnlyCount} report-only ${row.reportOnlyCount === 1 ? "entry" : "entries"} — `, "")}
          </p>
          <ul className="mt-1 space-y-1 text-xs">
            {row.reportOnly.map((entry) => (
              <li key={`${entry.address}\u0000${entry.network}`} className="min-w-0" style={{ overflowWrap: "anywhere" }}>
                <code className="font-mono text-[11px] text-ink/80" title={entry.address}>
                  {shortPayee(entry.address)}
                </code>{" "}
                <span className="text-ink/50">{entry.network}</span>{" "}
                <span className="rounded-full border border-ink/20 px-1.5 py-0.5 text-[10px] font-semibold text-ink/60">
                  {CLASS_LABEL[entry.class]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {row.challengeOnlyCount > 0 ? (
        <div className="mt-3 min-w-0 rounded border border-ink/20 bg-ink/[0.03] p-3" data-payee-source-challenge-only={row.host}>
          <p className="text-xs font-bold text-ink">{row.challengeOnlyCount} challenge-only</p>
          <EntryList entries={row.challengeOnly} empty="none" />
        </div>
      ) : null}

      {row.notes ? <p className="mt-2 text-[11px] leading-snug text-ink/50">{row.notes}</p> : null}
    </article>
  );
}

/** The two-source payee set on the payee view (`/market/payees`). */
export function PayeeSourceSetPanel({ record = PAYEE_SOURCE_SETS }: { record?: typeof PAYEE_SOURCE_SETS }) {
  return (
    <section
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      id="payee-source-sets"
      data-payee-source-sets
      data-payee-source-measured-at={record.at ?? "unstated"}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">R788 · the payee set per host · measured {record.at ?? "unstated"}</p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        Two sources name a host&apos;s payees, and they do not always agree
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">
        A host&apos;s payee set is not one list. This panel shows the <strong>402 challenge&apos;s payTo per network</strong>{" "}
        and the <strong>observatory report&apos;s payoutAddresses</strong> side by side and flags every entry only one
        source names. Of the {record.totals.hosts} hosts read, {record.totals.hostsAgree} agree,{" "}
        {record.totals.hostsReportWider} have report-only payees and {record.totals.hostsChallengeUnread} could not be
        read on the challenge side.
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55" data-payee-source-provenance>
        {payeeSourceProvenanceSentence(record)}
      </p>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="min-w-0 rounded border border-ink/20 bg-ink/[0.04] p-4" data-payee-source-treasury>
          <p className="text-xs font-bold uppercase tracking-wide text-ink/60">The payee is a treasury</p>
          <p className="mt-1 text-sm leading-relaxed text-ink/80">{treasuryCaveatSentence(record)}</p>
          {record.caveats.treasury?.evidence ? (
            <p className="mt-1 text-[11px] leading-snug text-ink/55">{record.caveats.treasury.evidence}</p>
          ) : null}
        </div>
        <div className="min-w-0 rounded border border-ink/20 bg-ink/[0.04] p-4" data-payee-source-x402-share>
          <p className="text-xs font-bold uppercase tracking-wide text-ink/60">The x402 share of Base USDC</p>
          <p className="mt-1 text-sm leading-relaxed text-ink/80">{x402ShareCaveatSentence(record)}</p>
          {record.caveats.x402Share?.evidence ? (
            <p className="mt-1 text-[11px] leading-snug text-ink/55">{record.caveats.x402Share.evidence}</p>
          ) : null}
        </div>
      </div>

      <div className="mt-4 rounded border border-ink/20 bg-ink/[0.04] p-4" data-transfer-attribution-rule>
        <p className="text-xs font-bold uppercase tracking-wide text-ink/60">
          Transfer attribution — the recipient is the key
        </p>
        <p className="mt-1 max-w-4xl text-sm leading-relaxed text-ink/80" data-transfer-attribution-key-sentence>
          {SELLER_ATTRIBUTION_RULE}
        </p>
        <p className="mt-1 max-w-4xl text-xs leading-relaxed text-ink/55" data-transfer-attribution-not-key>
          {SELLER_ATTRIBUTION_NOT_KEY}
        </p>
        {record.sharedSet.addresses.filter((address) => isEvmBaseAddress(address)).map((address) => (
          <SharedRecipientUnattributedNotice key={address} address={address} />
        ))}
        {record.sharedSet.basis ? (
          <p className="mt-2 max-w-4xl text-[11px] leading-snug text-ink/55" data-shared-recipient-basis>
            {record.sharedSet.basis}
          </p>
        ) : null}
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {record.hosts.map((row) => (
          <HostCard key={row.host} row={row} />
        ))}
      </div>

      <div className="mt-4 rounded border border-ink/15 p-4" data-payee-source-limits>
        <p className="text-xs font-bold uppercase tracking-wide text-ink/60">What this can and cannot say</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink/70">
          {PAYEE_SOURCE_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

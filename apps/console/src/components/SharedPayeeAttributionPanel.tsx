import { SolanaSharedLegPanel } from "@/components/SolanaSharedLegPanel";
import {
  SHARED_PAYEE_ATTRIBUTION,
  SHARED_PAYEE_ATTRIBUTION_RULE,
  agentfuelCorrectionSentence,
  formatAttributionCount,
  formatAttributionUsd,
  sharedPayeeAllRoutesSentence,
  sharedPayeeFor,
  sharedPayeeHostsSentence,
  sharedPayeeLabel,
  sharedPayeeSplitSentence,
  sharedPayeeSummarySentence,
  uniqueByHostSentence,
  type SharedPayeeRecord,
} from "@/lib/shared-payee-attribution";

function shortPayee(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function SplitStats({ payee, tone }: { payee: SharedPayeeRecord; tone: "console" | "board" }) {
  const rows: { key: "unique" | "ambiguous" | "unmatched"; label: string; note: string }[] = [
    { key: "unique", label: "unique", note: "one candidate host advertises that price" },
    { key: "ambiguous", label: "ambiguous", note: "two or more candidate hosts share that price" },
    { key: "unmatched", label: "unmatched", note: "no candidate host advertises that price" },
  ];
  return (
    <div
      className={tone === "console" ? "mt-3 grid grid-cols-3 gap-1.5 sm:gap-2" : "scan-split"}
      data-shared-payee-split={payee.payee}
      style={tone === "board" ? { marginTop: 10, gap: 10, gridTemplateColumns: "repeat(3, minmax(0, 1fr))" } : undefined}
    >
      {rows.map((row) => {
        const counts = payee.recorded_path[row.key];
        return (
          <div
            key={row.key}
            className={tone === "console" ? "min-w-0 sm:rounded sm:border sm:border-ink/10 sm:bg-ink/[0.03] sm:p-2" : "scan-panel"}
            data-shared-payee-class={row.key}
            data-shared-payee-transfers={counts.transfers7d}
            data-shared-payee-usdc={counts.usdc}
            style={{ minWidth: 0 }}
          >
            <p className={tone === "console" ? "text-xs font-semibold uppercase tracking-wide text-ink/55" : "scan-window"}>
              <strong>{row.label}</strong>
            </p>
            <p
              className={tone === "console" ? "mt-1 text-xs font-bold text-ink sm:text-sm" : ""}
              style={{ overflowWrap: "anywhere" }}
            >
              {formatAttributionCount(counts.transfers7d)} / {formatAttributionUsd(counts.usdc)} USDC
            </p>
            <p className={tone === "console" ? "mt-1 text-[11px] leading-snug text-ink/55" : "scan-window"}>{row.note}</p>
          </div>
        );
      })}
    </div>
  );
}

function CandidateHosts({ payee, tone }: { payee: SharedPayeeRecord; tone: "console" | "board" }) {
  return (
    <div className="mt-3 min-w-0" data-shared-payee-candidate-hosts={payee.payee}>
      <p className={tone === "console" ? "text-xs font-semibold text-ink/70" : "scan-window"}>
        <strong>Candidate hosts · recorded-path price</strong>
      </p>
      <ul
        className={tone === "console" ? "mt-1 space-y-1 text-xs text-ink/70" : "scan-host-list"}
        style={{ paddingLeft: 0 }}
      >
        {payee.candidate_hosts.map((host) => (
          <li
            key={host.host}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              columnGap: 8,
              alignItems: "baseline",
              minWidth: 0,
              padding: 0,
              overflowWrap: "anywhere",
            }}
          >
            <code style={{ minWidth: 0, overflowWrap: "anywhere", wordBreak: "break-word" }}>{host.host}</code>
            <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
              ${formatAttributionUsd(host.recorded_path_price_usd, 6)}
            </span>
          </li>
        ))}
      </ul>
      <p className={tone === "console" ? "mt-1 text-[11px] leading-snug text-ink/55" : "scan-window"}>
        {sharedPayeeHostsSentence(payee)}
      </p>
    </div>
  );
}

function PayeeDetail({ payee, tone }: { payee: SharedPayeeRecord; tone: "console" | "board" }) {
  const allRoutes = sharedPayeeAllRoutesSentence(payee);
  const isAgentfuel = payee.label === "agentfuel/fizzl";
  if (payee.transfers_count === 0) {
    return (
      <>
        <p className={tone === "console" ? "mt-2 text-sm leading-relaxed text-ink/70" : "scan-window"} data-shared-payee-empty={payee.payee}>
          Received nothing in the window — nothing to classify.
        </p>
        <CandidateHosts payee={payee} tone={tone} />
      </>
    );
  }
  return (
    <>
      <p className={tone === "console" ? "mt-2 text-sm leading-relaxed text-ink/70" : "scan-window"} data-shared-payee-split-sentence={payee.payee}>
        {sharedPayeeSplitSentence(payee)}
      </p>
      <SplitStats payee={payee} tone={tone} />
      <p className={tone === "console" ? "mt-2 text-xs leading-relaxed text-ink/70" : "scan-window"} data-shared-payee-unique-by-host={payee.payee}>
        <strong>Unique by host:</strong> {uniqueByHostSentence(payee)}.
      </p>
      <CandidateHosts payee={payee} tone={tone} />
      {allRoutes ? (
        <div
          className={tone === "console" ? "mt-3 rounded border border-amber-600/30 bg-amber-500/[0.08] p-3" : "bs-callout"}
          data-shared-payee-all-routes={payee.payee}
        >
          <p className={tone === "console" ? "text-xs font-bold text-ink" : ""}>
            <strong>All probed routes: {formatAttributionCount(payee.other_routes!.matched.transfers7d)} / {formatAttributionUsd(payee.other_routes!.matched.usdc)} matched · {formatAttributionCount(payee.other_routes!.unmatched.transfers7d)} / {formatAttributionUsd(payee.other_routes!.unmatched.usdc, 2)} unmatched</strong>
          </p>
          <p className={tone === "console" ? "mt-1 text-xs leading-relaxed text-ink/70" : "scan-window"} data-agentfuel-not-x402>
            {allRoutes} {isAgentfuel ? "This 98.95 USDC is not x402 at advertised prices and is not one host's volume." : ""}
          </p>
        </div>
      ) : null}
    </>
  );
}

/** The shared-payee section on the payee view (`/market/payees`). */
export function SharedPayeeAttributionSection({
  record = SHARED_PAYEE_ATTRIBUTION,
}: {
  record?: typeof SHARED_PAYEE_ATTRIBUTION;
}) {
  const correction = record.summary.agentfuel_fizzl_correction;
  return (
    <section
      className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      id="shared-payee-attribution"
      data-shared-payee-attribution
      data-shared-payee-measured-at={record.measured_at}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">R618 · shared payees · measured {record.measured_at}</p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        Shared payees — a transfer is never one host&apos;s volume
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-payee-rule>
        <strong>{SHARED_PAYEE_ATTRIBUTION_RULE}</strong>
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-shared-payee-summary>
        {sharedPayeeSummarySentence(record)}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3" data-shared-payee-totals>
        {(["unique", "ambiguous", "unmatched"] as const).map((key) => {
          const counts = record.summary.recorded_path[key];
          return (
            <div key={key} className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4" data-shared-payee-total={key}>
              <p className="text-xs uppercase tracking-wide text-ink/50">{key}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-ink" style={{ overflowWrap: "anywhere" }}>
                {formatAttributionCount(counts.transfers7d)} / {formatAttributionUsd(counts.usdc)}
              </p>
              <p className="mt-1 text-xs leading-snug text-ink/60">
                {key === "unique"
                  ? "one candidate host advertises that price"
                  : key === "ambiguous"
                    ? "two or more candidate hosts share that price"
                    : "no candidate host advertises that price"}
              </p>
            </div>
          );
        })}
      </div>
      <div className="mt-4 rounded border border-amber-600/30 bg-amber-500/[0.08] p-4" data-agentfuel-correction>
        <h3 className="text-sm font-bold text-ink">
          agentfuel/fizzl · {formatAttributionUsd(correction.usdc, 4)} USDC · not x402 at advertised prices
        </h3>
        <p className="mt-1 max-w-4xl text-sm leading-relaxed text-ink/70" data-agentfuel-correction-sentence>
          {agentfuelCorrectionSentence(record)}
        </p>
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {record.payees.map((payee) => (
          <article
            key={payee.payee}
            className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-4"
            data-shared-payee={payee.payee}
            data-shared-payee-label={payee.label}
            data-shared-payee-shared="true"
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h3 className="text-sm font-bold text-ink">{payee.label}</h3>
              <span
                className="inline-block rounded-full border border-amber-600/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-ink/80"
                data-shared-payee-badge
              >
                {sharedPayeeLabel(payee)}
              </span>
            </div>
            <p
              className="mt-1 font-mono text-[11px] leading-snug text-ink/55"
              title={payee.payee}
              data-shared-payee-address={payee.payee}
            >
              {shortPayee(payee.payee)}
            </p>
            <p className="mt-2 text-sm font-semibold text-ink" data-shared-payee-transfers={payee.transfers_count} data-shared-payee-usdc={payee.transfers_usdc}>
              {formatAttributionCount(payee.transfers_count)} transfers / {formatAttributionUsd(payee.transfers_usdc)} USDC
            </p>
            <PayeeDetail payee={payee} tone="console" />
          </article>
        ))}
      </div>
      <SolanaSharedLegPanel />
      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/50">
        Derived from the committed R604 Base USDC capture ({record.window.capture_at ?? "unstated date"}) and the
        recorded-path accepts of each candidate host in R588/R455; the 0x6B0F other routes were probed{" "}
        {record.payees.find((p) => p.label === "agentfuel/fizzl")?.other_routes?.probe_date ?? record.measured_at}.
        A shared-payee transfer total is never one host&apos;s volume.
      </p>
    </section>
  );
}

/** The shared-payee card on 402board `/p/[payee]` and `/seller/[address]`. */
export function SharedPayeeAttributionCard({ address }: { address: string }) {
  const payee = sharedPayeeFor(address);
  if (!payee) return null;
  return (
    <section
      className="scan-panel"
      data-shared-payee-panel
      data-shared-payee={payee.payee}
      data-shared-payee-shared="true"
      style={{ marginTop: 26 }}
    >
      <div className="scan-panel-head">
        <h2>Shared payee · {sharedPayeeLabel(payee)}</h2>
        <p className="scan-window">
          This address is a shared payee: {payee.candidate_hosts.length} candidate host
          {payee.candidate_hosts.length === 1 ? "" : "s"} advertise it. Its transfer total is never shown as one host&apos;s volume.
        </p>
      </div>
      <p className="scan-window" data-shared-payee-rule>
        {SHARED_PAYEE_ATTRIBUTION_RULE}
      </p>
      <PayeeDetail payee={payee} tone="board" />
      {payee.label === "agentfuel/fizzl" ? (
        <div className="bs-callout" data-agentfuel-correction>
          <p className="scan-window">
            <strong>agentfuel/fizzl · {formatAttributionUsd(payee.transfers_usdc, 4)} USDC · not x402 at advertised prices</strong>
          </p>
          <p className="scan-window" data-agentfuel-correction-sentence>
            {agentfuelCorrectionSentence()}
          </p>
        </div>
      ) : null}
    </section>
  );
}

import Link from "next/link";
import { AddressCopy } from "@/components/AddressCopy";
import {
  CDP_FEE_PAYER_SENTENCE,
  NO_OBSERVED_SETTLEMENT,
  SETTLING_ADDRESS_KIND,
  SETTLING_LABELS,
  attributionCapture,
  facilitatorSettlingRows,
  observedDefinition,
  settlerActivity,
  settlerActivityFor,
  settlingCounts,
  type FacilitatorSettlingRow,
} from "@/lib/facilitator-settling";
import { FEE_SPONSOR_IS_OPTIONAL } from "@/lib/sponsor-concentration";
import {
  FACILITATOR_SPLIT,
  facilitatorMetric,
  facilitatorPayeeRule,
  facilitatorSplitHeadline,
  formatFacilitatorMetric,
  formatSplitCount,
} from "@/lib/facilitator-split";
import { SponsorConcentrationPanel } from "@/components/SponsorConcentrationPanel";

/**
 * **The settling address beside every facilitator (#961).**
 *
 * The board names facilitators; a name alone gives a reader nothing to check. Each row here carries the
 * settler address (the transaction sender, `tx.from`) the committed attribution capture observed
 * submitting for that facilitator, or — when the capture observed no settlement for it — the exact
 * sentence `unattributed — no settlement observed` and no address at all. The label is derived from
 * the committed artefact, never typed into this component.
 *
 * The `data-facilitator`, `data-settling-label` and `data-settling-address` attributes exist so a test
 * can parse every rendered row and fail on a missing label, an invented address, or an address on an
 * unattributed row.
 */

function Evidence({ row }: { row: FacilitatorSettlingRow }) {
  if (row.label === SETTLING_LABELS.unattributed) {
    return (
      <span style={{ opacity: 0.7 }}>
        {row.mapped
          ? "Its settler addresses are on the committed map, but the capture recorded no transfer submitted by them — no address is claimed."
          : "Not on the committed facilitator map, so there is no address to check and none is guessed."}
      </span>
    );
  }
  const amount = `$${row.evidence.usdc.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <span style={{ opacity: 0.7 }}>
      {row.evidence.transfers.toLocaleString("en-US")} settlement{row.evidence.transfers === 1 ? "" : "s"} ·{" "}
      {amount} · capture read {row.evidence.readOn}
      {row.evidence.partial ? " (partial — uncovered block ranges or unresolved tx senders are in the capture)" : ""}
    </span>
  );
}

export function FacilitatorSettlingPanel({ methodHref = "/board/method" }: { methodHref?: string } = {}) {
  const capture = attributionCapture();
  const rows = facilitatorSettlingRows();
  const counts = settlingCounts(rows);

  return (
    <section className="board-section facilitator-settling" aria-labelledby="facilitators-settling-heading" data-facilitator-settling>
      <div className="board-section-head">
        <h2 id="facilitators-settling-heading">The facilitators on this board — and the address we observed settling</h2>
        <span className="board-section-sub">
          {counts.observed} observed · {counts.unattributed} unattributed · {counts.total} facilitators
        </span>
      </div>

      <div
        className="board-section facilitator-pool-split"
        data-facilitator-split
        data-facilitator-pool-addresses={FACILITATOR_SPLIT.pool.addresses}
        data-facilitator-pool-count-share={FACILITATOR_SPLIT.pool.shareOfTransfersPct}
        data-facilitator-pool-value-share={FACILITATOR_SPLIT.pool.shareOfUsdcPct}
        data-facilitator-split-captured-at={FACILITATOR_SPLIT.recordedOn}
      >
        <h3>The facilitator split is a {FACILITATOR_SPLIT.pool.label}, not one address</h3>
        <p className="board-note" data-facilitator-split-sentence>
          {facilitatorSplitHeadline()}
        </p>
        <p className="board-note">
          Measured {FACILITATOR_SPLIT.recordedOn} from <code>{FACILITATOR_SPLIT.sources.research}</code> over the{" "}
          {FACILITATOR_SPLIT.window.label}: {formatSplitCount(FACILITATOR_SPLIT.totals.transfers)} transfers,{" "}
          {formatSplitCount(FACILITATOR_SPLIT.totals.settlementAddresses)}{" "}
          settlement addresses, {formatSplitCount(FACILITATOR_SPLIT.totals.payees)} payees. {facilitatorPayeeRule()}
        </p>
        <div className="board-table-wrap">
          <table className="board-table facilitator-split-table" data-facilitator-split-table>
            <thead>
              <tr>
                <th scope="col">Settlement group</th>
                <th scope="col">Addresses</th>
                <th scope="col">By count</th>
                <th scope="col">By value</th>
              </tr>
            </thead>
            <tbody>
              {(["pool", "residual", "selfSettled"] as const).map((group) => {
                const label =
                  group === "pool"
                    ? FACILITATOR_SPLIT.pool.label
                    : group === "residual"
                      ? `residual ${FACILITATOR_SPLIT.residual.addresses} addresses`
                      : "self-settled (subset of residual)";
                const addresses =
                  group === "pool"
                    ? FACILITATOR_SPLIT.pool.addresses
                    : group === "residual"
                      ? FACILITATOR_SPLIT.residual.addresses
                      : null;
                return (
                  <tr key={group} data-facilitator-split-row={group}>
                    <td data-label="Settlement group" data-source="settlements-index" data-captured-at={FACILITATOR_SPLIT.recordedOn}>{label}</td>
                    <td
                      className="board-num"
                      data-label="Addresses"
                      data-source="settlements-index"
                      data-captured-at={FACILITATOR_SPLIT.recordedOn}
                      data-facilitator-split-addresses={addresses ?? undefined}
                      data-facilitator-self-settled-transfers={
                        group === "selfSettled" ? FACILITATOR_SPLIT.selfSettled.transfers : undefined
                      }
                    >
                      {addresses === null ? "subset" : formatSplitCount(addresses)}
                    </td>
                    <td data-label="By count" data-source="settlements-index" data-captured-at={FACILITATOR_SPLIT.recordedOn} data-metric={`${group}.count`}>
                      {formatFacilitatorMetric(facilitatorMetric(FACILITATOR_SPLIT, group, "count"))}
                    </td>
                    <td data-label="By value" data-source="settlements-index" data-captured-at={FACILITATOR_SPLIT.recordedOn} data-metric={`${group}.value`}>
                      {formatFacilitatorMetric(facilitatorMetric(FACILITATOR_SPLIT, group, "value"))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="board-note">
        <strong>What the address is.</strong> It is {SETTLING_ADDRESS_KIND}. A facilitator is not the seller whose
        payment it settles: the buyer is the USDC Transfer <code>from</code>, the seller&apos;s address is the{" "}
        <code>payTo</code> that receives the money, and the fee sponsor on Solana pays the network fee when the
        settlement uses it. Those are different addresses, and this column shows only the transaction sender (<code>tx.from</code>), the
        facilitator&apos;s settler address that submitted the transfer.
      </p>
      <p className="board-note" data-fee-sponsor-optional>
        {FEE_SPONSOR_IS_OPTIONAL}
      </p>
      <SponsorConcentrationPanel />
      <p className="board-note">{observedDefinition()}</p>
      {/* The board-note grey is the page's faint tone; these two lines carry a number and an address count, so they get the dim tone a vision pass could read. */}
      <p className="board-note" style={{ color: "var(--lp-dim, #9aa0b0)" }} data-fee-payer>
        <strong>Who pays the facilitator.</strong> {CDP_FEE_PAYER_SENTENCE} Against the average ticket it is small: $0.001
        is 0.6% of the $0.167 average settlement (x402-trust, 30-day Base+Solana series, read 2026-12-26), so it is a cost the
        seller absorbs, not a markup a buyer sees.
      </p>
      {(() => {
        const activity = settlerActivity().filter((row) => row.live + row.idle > 0);
        if (activity.length === 0) return null;
        return (
          <p className="board-note" style={{ color: "var(--lp-dim, #9aa0b0)" }} data-settler-activity>
            <strong>Which settler addresses still send.</strong>{" "}
            {activity
              .map(
                (row) =>
                  `${row.operator}: ${row.live} of ${row.live + row.idle} measured sending, ${row.idle} idle`,
              )
              .join("; ")}
            {activity[0]?.checkedOn ? ` (checked ${activity[0].checkedOn})` : ""}. An idle address stays on the map so an
            older settlement still attributes; it is not a sender today.
          </p>
        );
      })()}

      <div className="board-table-wrap">
        <table className="board-table facilitator-settling-table">
          <thead>
            <tr>
              <th scope="col">Facilitator</th>
              <th scope="col">Settling address (transaction sender)</th>
              <th scope="col">Label</th>
              <th scope="col">What supports it</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.facilitator}
                data-facilitator={row.facilitator}
                data-settling-label={row.label}
                data-settling-mapped={row.mapped ? "true" : "false"}
              >
                <td data-source="settlements-index" data-captured-at={capture.readOn} style={{ fontWeight: 600 }}>{row.facilitator}</td>
                <td data-source="settlements-index" data-captured-at={capture.readOn}>
                  {row.label === SETTLING_LABELS.observed ? (
                    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}>
                      {row.addresses.map((entry) => (
                        <span key={entry.address} data-settling-address={entry.address} data-settler-activity-state={settlerActivityFor(entry.address) ?? "unmeasured"} title={`${entry.source} (read ${entry.readOn})`}>
                          <AddressCopy address={entry.address} />
                          {settlerActivityFor(entry.address) === "idle" ? (
                            <span style={{ fontSize: 11, opacity: 0.7 }}> (idle)</span>
                          ) : null}
                          <a
                            href={`https://basescan.org/address/${entry.address}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ marginLeft: 4, fontSize: 11 }}
                          >
                            Basescan
                          </a>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span data-settling-none="true" style={{ opacity: 0.8 }}>
                      {NO_OBSERVED_SETTLEMENT}
                    </span>
                  )}
                </td>
                <td data-source="settlements-index" data-captured-at={capture.readOn}>
                  <strong>{row.label}</strong>
                </td>
                <td data-source="settlements-index" data-captured-at={capture.readOn} style={{ fontSize: 12.5 }}>
                  <Evidence row={row} />
                  {row.label === SETTLING_LABELS.observed ? (
                    <div style={{ fontSize: 11.5, opacity: 0.55, marginTop: 2 }}>
                      Source:{" "}
                      {row.addresses.map((entry, index) => (
                        <span key={entry.address}>
                          {index > 0 ? ", " : ""}
                          <a href={entry.source} target="_blank" rel="noopener noreferrer">
                            {entry.source.replace(/^https?:\/\//, "")}
                          </a>{" "}
                          (read {entry.readOn})
                        </span>
                      ))}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="board-note">
        Capture:{" "}
        <code>{capture.path}</code> — read {capture.readOn}, window {capture.from ?? "unrecorded"} to{" "}
        {capture.to ?? "unrecorded"}. The facilitator map is <code>{capture.mapPath}</code>, read {capture.mapReadOn}.
        The set is the facilitators this page lists, not every facilitator in the market; absence from the capture is{" "}
        <strong>unattributed</strong>, never evidence that a facilitator has no settlement address.{" "}
        <Link href={methodHref}>The attribution rule and the three addresses →</Link>
      </p>
    </section>
  );
}

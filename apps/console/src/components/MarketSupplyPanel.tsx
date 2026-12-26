import type { CSSProperties } from "react";
import {
  PAYEE_OBSERVATION_DAYS,
  buildPayeeDelta,
  buildPayeeEntryExit,
  buildSeries,
  concentrationOf,
  concentrationNotice,
  payeeDeltaAddresses,
  payeeDeltaSummary,
  payeeEntryExitMetrics,
  topPayees,
} from "@/lib/market-series";
import type { MarketSupplyRow } from "@/lib/market-demand";
import { asCount, UNREADABLE } from "@/lib/numeric";
import {
  ROTATION_DEFINITION,
  SWEEP_ROTATIONS,
  newPayerCorrectionAllowed,
  rotationLine,
} from "@/lib/sweep-rotations";
import { formatPopulation, populationFigure } from "@/lib/population-figure";

/**
 * Supply's top-10 payees table and concentration line (#322).
 *
 * `top_payees` is a catalogue claim: the collector aggregates the ten addresses with the most accepts that day. The
 * table renders exactly those rows and the concentration sentence names the denominator — the row's own `accepts`
 * total for the same date — so "X% of accepts" cannot be read as a share of anything the catalogue did not measure.
 *
 * The payee column shows an address, not an identity, and the note under the table says so.
 */

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.68,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

function shortAddress(address: string): string {
  return address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
}

function PayeeAddressLine({
  label,
  addresses,
  kind,
  hideWhenEmpty = false,
}: {
  label: string;
  addresses: string[];
  kind?: string;
  hideWhenEmpty?: boolean;
}) {
  if (addresses.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <p style={{ margin: "2px 0 0", fontSize: 12.5, opacity: 0.75 }}>
        {label}: none.
      </p>
    );
  }
  const { shown, more } = payeeDeltaAddresses(addresses);
  return (
    <p
      data-payee-line={kind}
      style={{ margin: "2px 0 0", fontSize: 12.5, lineHeight: 1.9, opacity: 0.85, overflowWrap: "anywhere" }}
    >
      {label}:{" "}
      {shown.map((address, index) => (
        <span key={address}>
          {index > 0 ? ", " : ""}
          <code
            style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5, overflowWrap: "anywhere", wordBreak: "break-word" }}
            title={address}
          >
            {address}
          </code>
        </span>
      ))}
      {more > 0 ? ` +${more.toLocaleString("en-US")} more` : ""}
    </p>
  );
}

export function MarketSupplyPanel({ rows, reason }: { rows: MarketSupplyRow[]; reason: string | null }) {
  if (reason !== null) {
    return (
      <p style={{ marginTop: 12, fontSize: 13.5, lineHeight: 1.6 }}>
        <strong>Could not read the catalogue.</strong> {reason}. The top-10 table and its concentration line are not
        shown, because a failed read is not an empty catalogue.
      </p>
    );
  }

  // One row per date, newest write wins; the table always describes the newest catalogue row, even if that row's
  // concentration is unreadable. Falling back to an older row for the table would put two dates in one block.
  const series = buildSeries(rows, () => 1);
  const row = series.latest?.row ?? null;
  if (row === null) {
    return (
      <p style={{ marginTop: 12, fontSize: 13.5, lineHeight: 1.6 }}>
        <strong>No catalogue row stored yet.</strong> There is no top-10 table to show, and no concentration share —
        neither is zero.
      </p>
    );
  }

  const top = topPayees(row);
  const payeeDelta = buildPayeeDelta(rows, row);
  const observation = buildPayeeEntryExit(rows, row);
  const accepts = asCount(row.accepts);
  const runDate = String(row.run_date);
  /** #1033 — the same population-count shape as every other /lab figure (source row + date). */
  const acceptsFigure =
    accepts === null
      ? null
      : populationFigure({
          count: accepts,
          population: "accepts",
          source: { file: "market_supply", field: "accepts" },
          date: runDate,
        });

  return (
    <>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "baseline", marginTop: 14 }}>
        <div data-figure="lab.supply.concentration">
          <div style={LABEL_STYLE}>Accepts concentration</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }}>
            {concentrationOf(row) === null ? "—" : `${(concentrationOf(row)! * 100).toFixed(2)}%`}
          </div>
        </div>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, maxWidth: 560, opacity: 0.75 }}>
          {concentrationNotice(row)}
        </p>
      </div>

      {top.length === 0 ? (
        <p style={{ marginTop: 12, fontSize: 13, lineHeight: 1.6, opacity: 0.75 }}>
          This row stores no readable <code>top_payees</code>, so there is no table and the concentration line has no
          numerator. That is missing data, not a market with no payees.
        </p>
      ) : (
        <div style={{ overflowX: "auto", marginTop: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", opacity: 0.6 }}>
                <th style={{ padding: "6px 4px", whiteSpace: "nowrap" }}>#</th>
                <th style={{ padding: "6px 4px", whiteSpace: "nowrap" }}>payee</th>
                <th style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>accepts</th>
                <th className="hidden sm:table-cell" style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>resources</th>
                <th className="hidden sm:table-cell" style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>hosts</th>
              </tr>
            </thead>
          <tbody>
            {top.map((payee, index) => {
              /**
               * #1033 — the panel runs inside `/lab`, so its population counts go through `PopulationFigure` too. The
               * source is the `market_supply` row for `runDate`; `top_payees[]` is the per-payee split of that read.
               */
              const acceptsRow = populationFigure({
                count: payee.accepts,
                population: "accepts",
                source: { file: "market_supply", field: "top_payees[].accepts" },
                date: runDate,
              });
              const resourcesRow = populationFigure({
                count: payee.resources,
                population: "resources",
                source: { file: "market_supply", field: "top_payees[].resources" },
                date: runDate,
              });
              const hostsRow = populationFigure({
                count: payee.hosts,
                population: "hostnames",
                source: { file: "market_supply", field: "top_payees[].hosts" },
                date: runDate,
              });
              return (
                <tr key={payee.payee} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                  <td style={{ padding: "6px 4px", opacity: 0.55, whiteSpace: "nowrap" }}>{index + 1}</td>
                  <td
                    style={{ padding: "6px 4px", fontFamily: "ui-monospace, monospace", fontSize: 12, whiteSpace: "nowrap" }}
                    title={payee.payee}
                  >
                    {shortAddress(payee.payee)}
                  </td>
                  <td style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>{formatPopulation(acceptsRow)}</td>
                  <td className="hidden sm:table-cell" style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>{formatPopulation(resourcesRow)}</td>
                  <td className="hidden sm:table-cell" style={{ padding: "6px 4px", textAlign: "right", whiteSpace: "nowrap" }}>{formatPopulation(hostsRow)}</td>
                </tr>
              );
            })}
            </tbody>
          </table>
        </div>
      )}

      <div
        style={{ marginTop: 16, paddingTop: 12, paddingBottom: 4, borderTop: "1px solid rgba(128,128,128,0.25)" }}
        data-payee-turnover
      >
        <div style={LABEL_STYLE}>Payee turnover · one day&apos;s set</div>
        {payeeDelta.comparable ? (
          <>
            <p style={{ margin: "4px 0 0", fontSize: 14.5, lineHeight: 1.55 }}>
              <strong>{payeeDeltaSummary(payeeDelta)}</strong>
            </p>
            <PayeeAddressLine label="Only in this day&apos;s set" addresses={payeeDelta.newPayees} />
            <PayeeAddressLine label="Only in the previous day&apos;s set" addresses={payeeDelta.gonePayees} />
            <p style={{ margin: "6px 0 0", maxWidth: 760, fontSize: 11.5, opacity: 0.72, lineHeight: 1.55, textWrap: "pretty" }}>
              Matched on the exact payee strings the catalogue returned. This is one day&apos;s set against the
              previous day, not a membership roll: a payee whose payments fall out of the 7-day window has not left,
              and a payee absent from a single catalogue read has not left either. A walk that lost a page, or an
              address the catalogue re-cased, would show up here as a set change; the set is only as complete as that
              day&apos;s catalogue read.
            </p>
          </>
        ) : (
          <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.6 }}>
            <strong>no comparable day</strong> — {payeeDelta.reason}. Set changes are not counted across a missing day.
          </p>
        )}
      </div>

      {/*
        #1124: entry and exit are a question about the record, not about one day's set. The block is separate from
        the turnover above so "absent from window" cannot be read as "left", and "first observed" cannot be read as
        "new to the market".
      */}
      <div
        style={{ marginTop: 16, paddingTop: 12, paddingBottom: 4, borderTop: "1px solid rgba(128,128,128,0.25)" }}
        data-payee-observation
        data-payee-as-of={observation.asOf ?? ""}
        data-payee-first-observed={observation.firstObserved.length}
        data-payee-returned={observation.returned.length}
        data-payee-absent={observation.absentFromWindow.length}
        data-payee-no-observation={observation.noObservation.length}
        data-payee-entry-readable={observation.entryReadable ? "true" : "false"}
      >
        <div style={LABEL_STYLE}>Payee observation · entry and exit</div>
        {observation.reason !== null ? (
          <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.6 }}>
            <strong>no observation window</strong> — {observation.reason}. First seen and no observation are not
            counted.
          </p>
        ) : (
          <>
            <p style={{ margin: "4px 0 0", fontSize: 14.5, lineHeight: 1.55 }}>
              <strong style={{ display: "inline-flex", flexWrap: "wrap", columnGap: 16, rowGap: 2 }}>
                {payeeEntryExitMetrics(observation).map((part) => (
                  <span key={part} style={{ whiteSpace: "nowrap" }}>
                    {part}
                  </span>
                ))}
              </strong>
            </p>
            {observation.entryReadable ? (
              <PayeeAddressLine
                kind="first-observed"
                label={`First observed ${observation.asOf}`}
                addresses={observation.firstObserved.map((entry) => entry.payee)}
                hideWhenEmpty
              />
            ) : (
              <p style={{ margin: "2px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.75 }}>
                Only one readable day in the loaded window, so first observation cannot be established; a payee
                present here may have been observed before it.
              </p>
            )}
            <PayeeAddressLine
              kind="returned"
              label="Observed again after a gap"
              addresses={observation.returned.map((entry) => entry.payee)}
              hideWhenEmpty
            />
            <PayeeAddressLine
              kind="absent-from-window"
              label={`Absent from window (last seen within ${observation.exitDays} days)`}
              addresses={observation.absentFromWindow.map((entry) => entry.payee)}
              hideWhenEmpty
            />
            <PayeeAddressLine
              kind="no-observation"
              label={`No observation in ${observation.exitDays} days`}
              addresses={observation.noObservation.map((entry) => entry.payee)}
              hideWhenEmpty
            />
            <p style={{ margin: "6px 0 0", maxWidth: 760, fontSize: 11.5, opacity: 0.72, lineHeight: 1.55, textWrap: "pretty" }}>
              Observation window {observation.windowStart ?? "unknown"} to {observation.asOf ?? "unknown"} (
              {observation.observedDays} readable day{observation.observedDays === 1 ? "" : "s"}). A day with no
              catalogue row is a gap, not an absence.&nbsp;
              {observation.censoredFirstSeen > 0
                ? `${observation.censoredFirstSeen.toLocaleString("en-US")} payee${
                    observation.censoredFirstSeen === 1 ? "" : "s"
                  } first appeared on the window's first day, so their first observation may predate the window. `
                : ""}
              &quot;No observation in {observation.exitDays} days&quot; is the strongest exit this window supports; it
              is not proof the payee left; a payee whose payments fall out of the 7-day window has not left either;
              the same is true of a payee absent from one catalogue read.
            </p>
          </>
        )}
      </div>

      {/*
        #1137: the payee-rotation line is derived from the dated host sweeps in docs/state, not from the
        catalogue row above. It sits with the payee counts so "seen earliest" and "rotation" are read
        together. An add and a coverage change are named as non-rotations; the exact-string count and the
        EVM re-casing count are both printed, so a reader can see how many addresses actually changed.
      */}
      <div
        style={{ marginTop: 16, paddingTop: 12, paddingBottom: 4, borderTop: "1px solid rgba(128,128,128,0.25)" }}
        data-payee-rotations={SWEEP_ROTATIONS.rotationsObserved}
        data-payee-rotation-hosts={SWEEP_ROTATIONS.hostsCompared}
        data-payee-rotation-pair={`${SWEEP_ROTATIONS.pairs[0]?.from ?? ""}→${SWEEP_ROTATIONS.pairs.at(-1)?.to ?? ""}`}
        data-payee-rotation-case-only={SWEEP_ROTATIONS.caseOnlyRotations}
        data-new-payer-correction-allowed={newPayerCorrectionAllowed() ? "true" : "false"}
      >
        <div style={LABEL_STYLE}>Payee rotations · adjacent sweep history</div>
        <p style={{ margin: "4px 0 0", fontSize: 14.5, lineHeight: 1.55 }}>
          <strong>{rotationLine()}</strong>
        </p>
        <p style={{ margin: "4px 0 0", maxWidth: 760, fontSize: 12.5, lineHeight: 1.6, opacity: 0.82 }}>
          Retained dated sweeps: {SWEEP_ROTATIONS.sweeps.map((sweep) => sweep.date).join(", ")}. In the pair{" "}
          {SWEEP_ROTATIONS.pairs.map((pair) => `${pair.from} → ${pair.to}`).join("; ")} there were{" "}
          {SWEEP_ROTATIONS.pairs.map((pair) => `${pair.added.toLocaleString("en-US")} hosts added and ${pair.removed.toLocaleString("en-US")} removed`).join("; ")}{" "}
          — an add is not a rotation, and a host with a null payTo in either sweep is a coverage change.{" "}
          {SWEEP_ROTATIONS.caseOnlyRotations > 0
            ? `${SWEEP_ROTATIONS.caseOnlyRotations.toLocaleString("en-US")} of the ${SWEEP_ROTATIONS.rotationsObserved.toLocaleString("en-US")} differing payTo strings are the same EVM address re-cased, so ${(SWEEP_ROTATIONS.rotationsObserved - SWEEP_ROTATIONS.caseOnlyRotations).toLocaleString("en-US")} changed address. `
            : ""}
          {newPayerCorrectionAllowed()
            ? "At least one rotation has been observed, so the correction-factor guard no longer refuses a factor; no correction factor is published on this page."
            : "No rotation has been observed, so the correction-factor guard refuses a factor until at least one rotation is observed."}
        </p>
        <p style={{ margin: "6px 0 0", maxWidth: 760, fontSize: 11.5, opacity: 0.72, lineHeight: 1.55, textWrap: "pretty" }}>
          {ROTATION_DEFINITION}
        </p>
      </div>

      <p style={{ marginTop: 8, fontSize: 11.5, opacity: 0.7, lineHeight: 1.5 }}>
        Read {runDate}; <span data-figure="lab.supply.accepts">{acceptsFigure === null ? UNREADABLE : formatPopulation(acceptsFigure)}</span> accepts in the catalogue
        that day. A payee is an address the catalogue lists, not an identified seller. A listing is a seller&apos;s
        claim; we have not paid these endpoints.
      </p>
    </>
  );
}

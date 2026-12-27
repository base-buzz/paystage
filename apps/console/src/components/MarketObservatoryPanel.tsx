import type { CSSProperties } from "react";
import SNAPSHOT_JSON from "@/lib/market-observatory.generated.json";
import { population, populationSentence, rankingUnitSentence } from "@/lib/population";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAPTURE_DATE, INFLOW_CAVEAT, INFLOW_LABEL, topInflowSentence } from "@/lib/market-inflow";
import { TRANSFERS_DEFINITION_CORE, transfersIndexCount } from "@/lib/transfers-index";
import { CoverageLabel } from "@/components/CoverageLabel";
import { ConcentrationDenominatorPanel } from "@/components/ConcentrationDenominatorPanel";
import { X402StatsParityPanel } from "@/components/X402StatsParityPanel";
import { MARKET_CONCENTRATION, formatCount } from "@/lib/market-concentration";
import { MARKET_POPULATION } from "@/lib/market-population";
import {
  COMMITTED_OBSERVATORY_COVERAGE,
  COMMITTED_X402_COVERAGE,
  directoryCoverage,
  observatorySplit,
  splitSentence,
} from "@/lib/network-coverage";

/** Mirrors the tolerance in `scripts/lib/market-observatory.mjs`, where the reason for it is written down (#727). */
const PROVIDER_TOLERANCE = 200;
import {
  ORGANIC_DEFINITION,
  REPORTED_DEFINITION,
  HOSTS_WITH_ADDRESS,
  formatWindowSeconds,
  organicForCommittedCapture,
  type OrganicFigures,
} from "@/lib/market-organic";

/**
 * The supply/demand block beside the catalogue panel (#579, #581).
 *
 * Four published figures, and the honesty is in the edges:
 *
 * - **Providers and with a transfer** come from the committed observatory row; **top-10 share** reads the
 *   latest committed market-series capture (`market-concentration.generated.json`, dated beside the tile),
 *   which is newer than the observatory snapshot until the next data sync (#1511).
 * - **The median is `unknown`, not a number.** The series records totals and a concentration share, not a
 *   percentile; quoting one from a research note would publish a figure the committed bytes cannot
 *   reproduce. The tile says so with the reason.
 * - **The aggregate excludes a named host.** `api.cleave.fi` is displayed in full but left out of the counted
 *   sum, because it is above the >100×-median-of-top-20 rule. The naive total is shown beside the counted one.
 * - **The parts do not add up to the dollar.** The row leaves $1 unattributed. The block prints the residual
 *   in the identity rather than letting a reader discover it, and names the cause as unknown.
 */

export type MarketObservatorySnapshot = {
  at: string;
  /** The display label the source reports; never parsed for a number (#1059). */
  window?: string;
  /** The machine-readable window, in seconds. A snapshot without it renders "window unknown" and no cut. */
  window_seconds?: number;
  source: string;
  providers: number;
  withTransfer: number;
  withTransferShare: number;
  top10Share: number;
  /** No percentile over the provider rows exists in the series, so the published median is null. */
  median: { value: number | null; reason: string };
  /**
   * The series, not just today (#618): each row is one capture, and two days is enough to show the shape without pretending it is a trend. The first readable
   * comparison is 2026-12-07, when seven days exist.
   */
  history?: {
    at: string;
    window: string | null;
    /** The typed window beside the label (#1059). */
    window_seconds?: number;
    providers: number | null;
    withTransfer: number | null;
    incomeCountedUsd: number | null;
    incomeNaiveUsd: number | null;
    excluded: { host: string; incomeUsd: number | null }[];
    /**
     * **Set only when the line cannot be re-derived from the input it names (#726).** The first three captures kept
     * the line but not the provider rows they summed, so no re-run can reproduce them. They stay in the series —
     * they are the only history there is — and this marker makes the gap visible instead of trusting them silently.
     */
    unreproducible?: { reason: string; row: string | null } | null;
  }[];
  income7dUsd: {
    countedUsd: number;
    naiveUsd: number;
    excludedUsd: number;
    unattributedUsd: number;
    residualReason: string | null;
    excluded: { host: string; income7dUsd: number; reasons?: string[] }[];
    outlierCutUsd: number | null;
    rule: string;
    /** The outlier rule is kept as a second cut, named separately from the validity rule (#810). */
    outlierRule?: string;
    /** The sentence beside the published total: what it includes and how many entries left it (#810). */
    provenance: string | null;
    /** The per-host validity audit, computed from the committed provider capture (#810). */
    validity?: {
      quantile: number;
      excludedCount: number;
      declarationCount: number;
      zeroPayToCount: number;
      excludedUsd: number;
      capturedDeclarations: number;
      coverage: string;
      excluded: { host: string; income7dUsd: number; transfers7d: number; reasons: string[] }[];
      ceiling: { quantile: number; valueUsd: number; population: number; rule: string };
      flaggedCount: number;
      flagged: {
        host: string;
        transfers7d: number;
        income7dUsd: number;
        perTransferUsd: number;
        multipleOfCeiling: number;
      }[];
    } | null;
  };
};

const SNAPSHOT = SNAPSHOT_JSON as MarketObservatorySnapshot;
const pop = population();

const LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  opacity: 0.55,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
};

const usd = (value: number) => `$${value.toLocaleString("en-US")}`;
const share = (value: number) => `${(value * 100).toFixed(1)}%`;

/**
 * **One figure invites the question; two figures answer it (#671).**
 *
 * The page used to publish only `reported`, so a reader could take facilitator settlement throughput for
 * buyer-to-seller demand. This block prints `reported` and `organic` together, each with its rule in the same place as
 * the number, and names the exclusion list, its version and its read date. When nothing was removable it says so —
 * equality is not evidence of an organic market, it is evidence that this capture could not identify the addresses.
 */
export function ReportedOrganicFigures({ figures }: { figures: OrganicFigures | null }) {
  if (figures === null) {
    return (
      <div
        data-reported-organic="unknown-window"
        style={{ marginTop: 14, padding: "10px 12px", border: "1px solid rgba(128,128,128,0.3)", borderRadius: 6 }}
      >
        <strong>window unknown</strong>
        <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.7 }}>
          The snapshot carries no <code style={{ fontSize: 11 }}>window_seconds</code>, so no reported/organic cut is derived
          from its display label.
        </p>
      </div>
    );
  }
  const removedNote =
    figures.removedUsd > 0
      ? `${usd(figures.removedUsd)} of settlements to excluded addresses was subtracted.`
      : "nothing was subtracted: none of the excluded addresses appears as a seller payee in the committed capture.";
  return (
    <div
      data-reported-organic="true"
      style={{ marginTop: 14, padding: "10px 12px", border: "1px solid rgba(128,128,128,0.3)", borderRadius: 6 }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16 }}>
        <div>
          <div style={LABEL_STYLE}>Reported · {formatWindowSeconds(figures.windowSeconds)}</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }} data-figure="observatory.reported">{usd(figures.reportedUsd)}</div>
          <CoverageLabel id="observatory.reported" coverage={COMMITTED_OBSERVATORY_COVERAGE} />
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.7 }}>{REPORTED_DEFINITION}</p>
        </div>
        <div>
          <div style={LABEL_STYLE}>Organic · {formatWindowSeconds(figures.windowSeconds)}</div>
          <div style={{ fontSize: 24, fontWeight: 620, lineHeight: 1.2 }} data-figure="observatory.organic">{usd(figures.organicUsd)}</div>
          <CoverageLabel id="observatory.organic" coverage={COMMITTED_OBSERVATORY_COVERAGE} />
          <p style={{ margin: "4px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.7 }}>{ORGANIC_DEFINITION}</p>
          <p style={{ margin: "2px 0 0", fontSize: 11.5, lineHeight: 1.5, opacity: 0.7 }}>
            reported {usd(figures.reportedUsd)} − {usd(figures.removedUsd)} = organic {usd(figures.organicUsd)}
          </p>
        </div>
      </div>
      <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.8 }} data-market-stability>
        <strong>What moves, and over what window.</strong> Over an hour the provider set does not move and the counted total moves about{" "}
        <strong>0.13%</strong> — two fetches an hour apart on 2026-12-03 found no provider added or gone. Across a day the population does
        move: the 2026-12-01 snapshot held <strong>125 more hostnames (providers)</strong> than its own series line. So every figure here is quoted with
        the population it was measured over — <strong>{figures.coverage.providersInCapture.toLocaleString("en-US")} hostnames (providers)</strong> in this
        capture — and the re-derivation check tolerates a provider movement of up to {PROVIDER_TOLERANCE} on the same day while demanding
        that every derived figure match exactly.{" "}
        <span data-market-refresh-variance>
          Between two captures of the same day the counted income moved <strong>1.7%</strong> (5,073 hostnames against the recorded 4,948 on
          2026-12-01) — that is the size of our own refresh variance, and it is why a line is only trusted when it re-derives from the
          snapshot stored with it. <strong>The series began 2026-11-30.</strong>
        </span>
      </p>
      <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.85 }}>
        <strong>Population, counted three ways:</strong> {populationSentence(pop)}. {rankingUnitSentence(pop)}
      </p>
      <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.8 }}>
        <strong>Exclusion list:</strong> <code style={{ fontSize: 11.5 }}>{figures.exclusionList.path}</code> v
        {figures.exclusionList.version}, read {figures.exclusionList.readOn} — {figures.coverage.addresses} address
        {figures.coverage.addresses === 1 ? "" : "es"} across {figures.coverage.operators} facilitator
        {figures.coverage.operators === 1 ? "" : "s"}. Of those, {figures.coverage.presentInCapture} appear as a payee in this capture;{" "}
        {figures.coverage.notRemovable} could not be removed from these bytes. {removedNote} The capture carries an address for{" "}
        {HOSTS_WITH_ADDRESS.toLocaleString("en-US")} host records of {figures.coverage.providersInCapture.toLocaleString("en-US")} hostnames, so
        this is a partial correction, not the whole one.{" "}
        {figures.removedUsd === 0
          ? "Organic equals reported here only because nothing was removable, not because the market is wholly organic."
          : null}
      </p>
      <details style={{ marginTop: 6, fontSize: 11.5, opacity: 0.8 }}>
        <summary>Which excluded addresses, and whether this capture could remove them</summary>
        <ul style={{ margin: "4px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
          {figures.removed.map((row) => (
            <li key={row.address}>
              <code style={{ fontSize: 11 }}>{row.address}</code> ({row.operator}) —{" "}
              {row.present ? `removed ${usd(row.incomeUsd)}${row.host ? ` from ${row.host}` : ""}` : "not present as a payee in this capture"}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function MarketObservatoryPanel({ snapshot = SNAPSHOT }: { snapshot?: MarketObservatorySnapshot }) {
  const { income7dUsd: income, history } = snapshot;
  const unreproducibleDays = (history ?? []).filter((day) => day.unreproducible !== null && day.unreproducible !== undefined);
  const windowSeconds =
    typeof snapshot.window_seconds === "number" && Number.isFinite(snapshot.window_seconds) && snapshot.window_seconds > 0
      ? snapshot.window_seconds
      : null;
  const windowLabel = windowSeconds === null ? "window unknown" : formatWindowSeconds(windowSeconds);
  const organic = windowSeconds === null ? null : organicForCommittedCapture(income.countedUsd, windowSeconds);
  const identity = `${usd(income.countedUsd)} counted + ${usd(income.excludedUsd)} excluded + ${usd(income.unattributedUsd)} unattributed = ${usd(income.naiveUsd)} naive`;

  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid rgba(128,128,128,0.25)" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between" }}>
        <h3 style={{ fontSize: 13, margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.65 }}>
          Supply and demand · {snapshot.at}
        </h3>
        <span style={{ fontSize: 11.5, opacity: 0.55 }}>
          source <code style={{ fontSize: 11 }}>{snapshot.source}</code>, read {snapshot.at}
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        <div data-figure="observatory.providers">
          <div style={LABEL_STYLE}>Hostnames listed (providers)</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }}>{snapshot.providers.toLocaleString("en-US")}</div>
          <CoverageLabel id="observatory.providers" coverage={directoryCoverage()} />
        </div>
        <div data-figure="observatory.withTransfer">
          <div style={LABEL_STYLE}>With a transfer · 7 days</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }}>
            {snapshot.withTransfer.toLocaleString("en-US")}{" "}
            <span
              data-market-share
              data-denominator-kind="probed"
              data-denominator-value={MARKET_POPULATION.probed}
              data-window={`${snapshot.window} · captured ${snapshot.at}`}
              style={{ fontSize: 15, fontWeight: 500, opacity: 0.75 }}
            >
              {share(snapshot.withTransferShare)} of {MARKET_POPULATION.probed.toLocaleString("en-US")} probed hosts ·{" "}
              {snapshot.window} · captured {snapshot.at}
            </span>
          </div>
          <CoverageLabel id="observatory.withTransfer" coverage={COMMITTED_OBSERVATORY_COVERAGE} />
        </div>
        <div data-figure="observatory.top10Share">
          <div style={LABEL_STYLE}>Top-10 share · {MARKET_CONCENTRATION.window}</div>
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }} data-observatory-top10={share(MARKET_CONCENTRATION.top10Share)}>
            {share(MARKET_CONCENTRATION.top10Share)}
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.65, lineHeight: 1.45, marginTop: 2 }}>
            {formatCount(MARKET_CONCENTRATION.providers)} providers · {MARKET_CONCENTRATION.at}
          </div>
          <CoverageLabel id="observatory.top10Share" coverage={COMMITTED_OBSERVATORY_COVERAGE} />
        </div>
        <div>
          <div style={LABEL_STYLE}>Median</div>
          {/*
            `unknown` is the published answer, not a placeholder. The row carries no percentile over its provider
            rows; if `value` ever becomes a number this branch still refuses to print it until the source does,
            and the reason sentence is the evidence for the blank.
          */}
          <div style={{ fontSize: 26, fontWeight: 620, lineHeight: 1.2 }}>unknown</div>
          <div style={{ fontSize: 11.5, opacity: 0.6, lineHeight: 1.45, marginTop: 2 }}>
            not published — {snapshot.median.reason}
          </div>
        </div>
      </div>

      <ConcentrationDenominatorPanel />

      {history && history.length > 0 ? (
        <div style={{ marginTop: 16 }}>
          <strong style={{ fontSize: 13 }}>The series so far</strong>
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 6, fontSize: 12.5 }}>
            <thead>
              <tr style={{ textAlign: "left", opacity: 0.6 }}>
                <th style={{ padding: "4px 6px" }}>capture</th>
                <th style={{ padding: "4px 6px" }}>hostnames (providers)</th>
                <th style={{ padding: "4px 6px" }}>{INFLOW_LABEL} counted</th>
                <th style={{ padding: "4px 6px" }}>naive USDC inflow</th>
              </tr>
            </thead>
            <tbody>
              {history.map((day) => (
                <tr key={day.at} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                  <td style={{ padding: "4px 6px" }}>
                    {day.at}
                    {day.unreproducible ? (
                      <span
                        data-unreproducible={day.at}
                        title={day.unreproducible.reason}
                        style={{
                          marginLeft: 6,
                          padding: "0 4px",
                          border: "1px solid rgba(180,120,40,0.55)",
                          borderRadius: 3,
                          fontSize: 10.5,
                          color: "#9a6418",
                          whiteSpace: "nowrap",
                        }}
                      >
                        unreproducible
                      </span>
                    ) : null}
                  </td>
                  <td style={{ padding: "4px 6px", fontVariantNumeric: "tabular-nums" }}>{day.providers?.toLocaleString("en-US") ?? "—"}</td>
                  <td style={{ padding: "4px 6px", fontVariantNumeric: "tabular-nums" }}>{day.incomeCountedUsd === null ? "—" : usd(day.incomeCountedUsd)}</td>
                  <td style={{ padding: "4px 6px", fontVariantNumeric: "tabular-nums", opacity: 0.75 }}>{day.incomeNaiveUsd === null ? "—" : usd(day.incomeNaiveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {unreproducibleDays.length > 0 ? (
            <div
              data-unreproducible-summary="true"
              style={{ margin: "8px 0 0", padding: "8px 10px", border: "1px solid rgba(180,120,40,0.45)", borderRadius: 5, fontSize: 12, lineHeight: 1.6 }}
            >
              <strong>Unreproducible lines, kept and labelled.</strong> The capture did not keep the provider rows it summed until
              2026-12-03, so these lines cannot be re-derived from a stored input — and no re-run will fix that. They stay in the series
              rather than being deleted, and are not presented as verified:
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {unreproducibleDays.map((day) => (
                  <li key={day.at}>
                    <strong>{day.at}</strong> — {day.unreproducible!.reason}
                    {day.unreproducible!.row ? <> ({day.unreproducible!.row})</> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.6, opacity: 0.75 }}>
            Each row is a <strong>{COMMITTED_OBSERVATORY_COVERAGE.label}</strong> capture of the observatory&apos;s{" "}
            <strong>{history[0]?.window ?? "window unknown"}</strong> window — the capture publishes no per-chain split — and every one excludes{" "}
            {history.flatMap((day) => day.excluded.map((x) => x.host)).filter((host, i, all) => all.indexOf(host) === i).join(", ")} under the same rule as
            the totals above — displayed, never summed. {history.length < 7 ? `${history.length} capture${history.length === 1 ? "" : "s"} so far; the window is comparable after seven.` : null}
          </p>
        </div>
      ) : null}

      <X402StatsParityPanel />

      <p style={{ marginTop: 14, fontSize: 13, lineHeight: 1.65 }}>
        <strong>{INFLOW_LABEL}, {windowLabel} to the observatory&apos;s {snapshot.at} capture.</strong>{" "}
        <strong data-figure="observatory.income">{usd(income.countedUsd)}</strong> counted of a naive <strong>{usd(income.naiveUsd)}</strong>. Excluded but still shown:{" "}
        {income.excluded.map((provider) => (
          <span key={provider.host}>
            <code style={{ fontSize: 12 }}>{provider.host}</code> at <strong>{usd(provider.income7dUsd)}</strong>
            {provider.reasons && provider.reasons.length > 0 ? (
              <span style={{ fontSize: 11.5, opacity: 0.75 }}> ({provider.reasons.map((reason) => reason.replace(/_/g, " ")).join(", ")})</span>
            ) : null}
            {income.excluded.length > 1 ? "; " : ""}
          </span>
        ))}
        . {income.rule}
        {income.outlierRule ? <> {income.outlierRule}</> : null}
      </p>

      {/*
        #810: a total with no provenance is a number a reader cannot check. This line states the population the
        income total includes, how many example/template/zero-payTo entries it excluded, and how the exclusion was
        counted — rendered from the committed artefact, never typed here.
      */}
      {income.provenance ? (
        <p
          style={{ marginTop: 4, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85, fontVariantNumeric: "tabular-nums" }}
          data-income-provenance
        >
          <strong>USDC inflow provenance.</strong> {income.provenance} <span data-inflow-caveat>{INFLOW_CAVEAT}.</span>
        </p>
      ) : null}

      {/*
        #1792: the income is every USDC receipt to a payout address, not an x402 call count. The band capture
        states the per-transfer average beside the top incomes, with the host's own advertised price.
      */}
      <p style={{ marginTop: 4, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }} data-income-per-transfer>
        <strong>Per-transfer average, {INFLOW_CAPTURE_DATE} payable-host capture.</strong> {topInflowSentence()}
      </p>

      {/*
        #810: the ceiling flags hosts, it does not hide them. The blocked host list below is the same data the
        artefact carries, so a reader can see which names the screening rule selected and by how much.
      */}
      {income.validity ? (
        <details style={{ marginTop: 6, fontSize: 12, lineHeight: 1.6, opacity: 0.85 }} data-income-per-transfer-ceiling>
          <summary>
            <strong>USDC inflow-per-transfer ceiling:</strong> ${income.validity.ceiling.valueUsd.toFixed(2)} — the{" "}
            {Math.round(income.validity.ceiling.quantile * 100)}th percentile over{" "}
            {income.validity.ceiling.population.toLocaleString("en-US")} payable hosts.{" "}
            <strong>{income.validity.flaggedCount}</strong> host{income.validity.flaggedCount === 1 ? "" : "s"} above it are flagged and kept
            visible.
          </summary>
          <p style={{ margin: "4px 0 0" }}>{income.validity.ceiling.rule}</p>
          {income.validity.flagged.length > 0 ? (
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {income.validity.flagged.slice(0, 10).map((host) => (
                <li key={host.host} data-income-flagged={host.host}>
                  <code style={{ fontSize: 11 }}>{host.host}</code> — ${host.income7dUsd.toFixed(2)} over{" "}
                  {transfersIndexCount(host.transfers7d)} = $
                  {host.perTransferUsd.toFixed(2)}/reported transfer ({host.multipleOfCeiling}× the ceiling)
                </li>
              ))}
            </ul>
          ) : null}
          <p style={{ margin: "4px 0 0", opacity: 0.8 }}>{income.validity.coverage}</p>
        </details>
      ) : null}

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }} data-income-repeat-sentence>
        <strong>USDC inflow is per payee.</strong> {INCOME_REPEAT_WARNING}
      </p>

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }} data-transfers-definition>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }} data-network-coverage="observatory.income" data-coverage-kind={COMMITTED_OBSERVATORY_COVERAGE.kind}>
        <strong>Network coverage.</strong> The 7-day income figure is <strong>{COMMITTED_OBSERVATORY_COVERAGE.label}</strong> — {COMMITTED_OBSERVATORY_COVERAGE.statement}.
        It is <strong>not</strong> a chain-complete market total, and no sentence here calls it one.
      </p>

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }} data-split-availability={observatorySplit().derivable ? "derivable" : "not-derivable"}>
        <strong>Per-chain split.</strong> {splitSentence()}
      </p>

      <ReportedOrganicFigures figures={organic} />

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }}>
        <strong>Network coverage of the x402 share.</strong> The share below is <strong>{COMMITTED_X402_COVERAGE.label}</strong> — {COMMITTED_X402_COVERAGE.statement}.
      </p>

      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }}>
        <strong>The parts do not balance to the dollar:</strong> {identity}.{" "}
        {income.unattributedUsd !== 0 ? (
          <>
            <strong>{usd(income.unattributedUsd)} unattributed</strong>
            {income.residualReason ? ` — ${income.residualReason}` : "."}
          </>
        ) : (
          "No residual: counted + excluded equals the naive total."
        )}
      </p>
    </div>
  );
}

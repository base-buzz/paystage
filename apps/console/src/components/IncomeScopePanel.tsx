import {
  INCOME_SCOPE,
  baseLabelProblem,
  chainCell,
  committedBaseLabelProblem,
  formatScopeCount,
  formatScopeUsd,
  incomeScopeLabel,
  incomeScopeNote,
  incomeScopeSentence,
  payeeSetChains,
} from "@/lib/market-income-scope";
import { TRANSFERS_DEFINITION_CORE, transfersIndexCount } from "@/lib/transfers-index";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";

/**
 * **The income count's scope, beside the number (#1801 / R730).**
 *
 * A reader takes `incomeOnBase` as the Base chain. This panel says what the count actually covers, prints
 * the per-chain split where it was measured, and refuses the Base label in the same render when the
 * report count is 10× the Base count or more. Every figure comes from the committed record; the panel
 * types none.
 */
export function IncomeScopePanel() {
  const record = INCOME_SCOPE;
  const chainCount = payeeSetChains(record).length;
  const baseProblem = committedBaseLabelProblem(record);
  const baseMultiple =
    record.perChain.find((row) => row.chain === "eip155:8453")?.transfers7d ?? null;
  const perTransferUsd =
    record.providerReport.transfers7d > 0
      ? record.providerReport.income7dUsd / record.providerReport.transfers7d
      : null;

  return (
    <section
      className="mt-10 overflow-hidden rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      data-income-scope={incomeScopeLabel(record)}
      data-income-scope-chains={chainCount}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">R730 · what the {INFLOW_LABEL} count covers</p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        {incomeScopeLabel(record)} · {record.host}
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-scope-sentence>
        {incomeScopeSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-scope-note>
        {incomeScopeNote(record)}
      </p>

      <p className="mt-3 max-w-4xl border-l-2 border-amber-600/50 pl-4 text-sm leading-relaxed text-ink" data-inflow-caveat>
        <strong>{INFLOW_LABEL}, not x402 revenue.</strong> {INFLOW_CAVEAT}. The average is{" "}
        {perTransferUsd === null ? "not measured (no reported transfer count)" : `$${perTransferUsd.toFixed(2)} per reported transfer across the set`};
        the per-chain rows say not measured where the chain was not read.
      </p>

      <p
        className="mt-3 max-w-4xl border-l-2 border-amber-600/50 pl-4 text-sm font-semibold leading-relaxed text-ink"
        data-income-scope-base-refusal={baseProblem ? "refused" : "allowed"}
      >
        {baseProblem
          ? baseProblem
          : `The Base label is still honest: the report count is under 10× the Base-chain count${
              baseMultiple === null ? "" : ` (Base ${formatScopeCount(baseMultiple)})`
            }.`}
      </p>

      {/*
        Two shapes of the same rows: a table where there is width for four columns, and one card per chain
        on a phone. The table was clipping its third column at 390px (the vision check, 2026-12-21).
      */}
      <div className="mt-4 hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-3 text-left text-xs text-ink/50">
            Per-chain split of the {incomeScopeLabel(record)}, measured {record.recordedOn}. A chain that was not
            read says so with its reason; it is never a $0 row.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">chain</th>
              <th className="py-2 pr-4 font-normal">status</th>
              <th className="py-2 pr-4 font-normal">measured</th>
              <th className="py-2 font-normal">method</th>
            </tr>
          </thead>
          <tbody>
            {record.perChain.map((row) => (
              <tr
                key={row.chain}
                className="border-t border-ink/10 align-top"
                data-income-scope-chain={row.chain}
                data-income-scope-status={row.status}
              >
                <td className="py-2 pr-6">
                  <ChainName row={row} />
                </td>
                <td className="whitespace-nowrap py-2 pr-4">{row.status.replace(/-/g, " ")}</td>
                <td className="py-2 pr-4">{chainCell(row)}</td>
                <td className="py-2 text-xs leading-relaxed text-ink/60">
                  {row.measurement}
                  <br />
                  {row.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="mt-4 space-y-3 md:hidden">
        {record.perChain.map((row) => (
          <li
            key={row.chain}
            className="rounded border border-ink/15 p-3"
            data-income-scope-chain={row.chain}
            data-income-scope-status={row.status}
          >
            <p className="text-sm">
              <ChainName row={row} />
            </p>
            <p className="mt-1 text-xs uppercase tracking-wide text-ink/40">{row.status.replace(/-/g, " ")}</p>
            <p className="mt-1 break-words text-sm">{chainCell(row)}</p>
            <p className="mt-2 text-xs leading-relaxed text-ink/60 [overflow-wrap:anywhere]">
              {row.measurement}
              <br />
              {row.note}
            </p>
          </li>
        ))}
      </ul>


      <p className="mt-3 text-xs leading-relaxed text-ink/50">
        Provider report ({INFLOW_LABEL}): {transfersIndexCount(record.providerReport.transfers7d)} /{" "}
        {formatScopeUsd(record.providerReport.income7dUsd)} across the set ({record.providerReport.windowNote}) ·{" "}
        {record.payeeSetSource}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink/50" data-transfers-definition>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink/50" data-income-repeat-sentence>
        <strong>Income is per payee.</strong> The provider report figure is the payee&apos;s income, repeated on
        each host that shares its payee. {INCOME_REPEAT_WARNING}
      </p>
    </section>
  );
}

/** A chain's name over its CAIP-2 id, wrapping the id rather than clipping it. */
function ChainName({ row }: { row: (typeof INCOME_SCOPE.perChain)[number] }) {
  return (
    <>
      <strong>{row.chainName}</strong>
      <br />
      <span className="inline-block max-w-full pr-1 font-mono text-xs text-ink/50 [overflow-wrap:anywhere]">
        {row.chain}
      </span>
    </>
  );
}

/** The label alone, for a table header or a compact row that already carries the figures. */
export function IncomeScopeLabel() {
  const record = INCOME_SCOPE;
  return (
    <span data-income-scope-label data-income-scope-chains={payeeSetChains(record).length}>
      {incomeScopeLabel(record)}
    </span>
  );
}

/** Re-exported so a call site can refuse a Base label with the record's own counts in one call. */
export { baseLabelProblem };

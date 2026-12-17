import {
  AbsenceBanner,
  AdminTable,
  Cell,
  EmptyTab,
  EnumChip,
  FigureGrid,
  MoneyFigure,
  Panel,
  PanelGrid,
  ProvenanceSplit,
  TextCell,
  provenanceSplitRows,
} from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatInteger, formatNzt, formatUsdc } from "@/lib/admin-format";
import {
  readMoney,
  summariseMoney,
  type MoneyData,
  type MoneyReadState,
} from "@/lib/admin-money";
import { UNREADABLE } from "@/lib/numeric";
import { adminFixtureMode, fixtureMoney } from "@/lib/admin-fixtures";
import { PROVENANCE_LABELS, emptyProvenanceCounts, normalizeSource } from "@/lib/provenance";

/**
 * `?tab=money` — settlements and paid calls in the page's window, from `events`.
 *
 * **Every money figure prints its four-label provenance split in the same figure** (`MoneyFigure` →
 * `ProvenanceSplit`): dev-loadgen, our-probe, operator-agent and unknown-agent, all four even when
 * zero. A settlement is never filtered by `events.source`; the split states what the aggregate
 * includes instead of implying every call was external demand.
 *
 * A window with no settled row is `0 settlements in this window` (a measured zero) or `never — no
 * settlement has ever been recorded` (no row anywhere), never four zeros. An unreadable table is one
 * absence banner and no figures at all.
 */

const MONEY_FAILURE: Record<MoneyReadState, string> = {
  ok: "",
  not_configured: "The events table is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "The events table needs a service key the Worker does not have",
  forbidden: "The events table refused the read (401/403)",
  unreachable: "The events table did not answer",
};

const NETWORK_LABEL: Record<string, string> = {
  "eip155:8453": "Base",
  "eip155:84532": "Base Sepolia",
};
const NETWORK_NAME: Record<string, string> = {
  Base: "eip155:8453",
  "Base Sepolia": "eip155:84532",
};

function networkLabel(network: string | null | undefined): string {
  if (!network) return "not stated";
  return NETWORK_LABEL[network] ?? network;
}

function txLink(network: string | null, hash: string | null): string | null {
  if (!hash) return null;
  if (network === "eip155:8453") return `https://basescan.org/tx/${hash}`;
  if (network === "eip155:84532") return `https://sepolia.basescan.org/tx/${hash}`;
  return null;
}

function paidTotal(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

export function MoneyView({ data }: { data: MoneyData }) {
  const window: OverviewWindow = data.window;
  const source = "events where decision = settled";

  if (data.read.state !== "ok") {
    return (
      <AbsenceBanner
        source="Settlements · events"
        what={`${MONEY_FAILURE[data.read.state] ?? MONEY_FAILURE.unreachable}. Settlement count and value, distinct paying addresses, the four-label provenance split and the last five settlements would be filled from it.`}
      />
    );
  }

  if (data.count === 0) {
    const never = data.ever.settled === false;
    const title = never ? "Never — no settlement has ever been recorded" : "0 settlements in this window";
    const meaning = never
      ? "The events table holds no settled row at all. Never is not the same as a zero in this window."
      : data.ever.settled === true
        ? `The ${window} window returned 0 settled rows while settled rows exist outside it — a measured zero, not never.`
        : `The query returned 0 settled rows in the ${window} window; whether a settlement has ever occurred was not checked.`;
    return <EmptyTab id="money-empty" title={title} meaning={meaning} />;
  }

  const paidOk = data.paid.state === "ok";
  const paidCounts = data.paid.counts;
  const paidSum = paidTotal(paidCounts);
  const lastFiveUsdc = emptyProvenanceCounts();
  for (const row of data.lastFive) {
    const label = normalizeSource(row.source);
    if (row.amountUsdc !== null) lastFiveUsdc[label] = Math.round((lastFiveUsdc[label] + row.amountUsdc) * 1_000_000) / 1_000_000;
  }
  const paidNever = paidOk && paidSum === 0 && data.ever.paidCalls === false;
  const paidValue = paidOk ? (paidNever ? "never" : formatInteger(paidSum)) : "unknown";
  const paidNote = paidNever
    ? "never — no paid call (decision = pay) has been recorded, so all four labels are zero"
    : paidOk
      ? `paid calls (decision = pay) · ${formatInteger(paidSum)} in this window${data.paid.truncated ? " (floor: the read hit its row cap)" : ""}`
      : "paid calls could not be read — the column is unknown, not zero";

  return (
    <PanelGrid>
      <Panel
        id="money-settlements"
        title="Settlements in the window"
        meaning="How many calls settled, the USDC value they moved, and who caused them."
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "settled rows" }}
        note={[
          data.read.truncated ? `the read hit its cap, so count and volume are floors over ${formatInteger(data.read.n ?? 0)} rows` : null,
          data.unreadableAmounts > 0
            ? `${formatInteger(data.unreadableAmounts)} settled row(s) carry an unreadable amount and are not in the volume`
            : null,
        ]
          .filter(Boolean)
          .join("; ") || undefined}
      >
        <FigureGrid>
          <MoneyFigure
            id="money-settled-count"
            value={formatInteger(data.count ?? 0)}
            label="settled calls"
            split={provenanceSplitRows(data.provenance.counts, formatInteger)}
          />
          <MoneyFigure
            id="money-settled-usdc"
            value={data.volumeUsdc === null ? UNREADABLE : `${formatUsdc(data.volumeUsdc)} USDC`}
            label="value settled"
            split={provenanceSplitRows(data.provenance.usdc, formatUsdc)}
          />
        </FigureGrid>
      </Panel>

      <Panel
        id="money-unique-payers"
        title="Distinct paying addresses"
        meaning="Distinct payer wallets behind those settlements, with the same four-label split."
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "settled rows" }}
        note={
          data.read.payersMissing && data.read.payersMissing > 0
            ? `${formatInteger(data.read.payersMissing)} settled row(s) carry no payer, so they are counted as settlements but not as payers. A wallet can appear under more than one label.`
            : "A wallet can appear under more than one label."
        }
      >
        <MoneyFigure
          id="money-paying-addresses"
          value={formatInteger(data.uniquePayers ?? 0)}
          label="distinct paying addresses in this window"
          split={provenanceSplitRows(data.provenance.payers, formatInteger)}
        />
      </Panel>

      <Panel
        id="money-sources"
        title="Paid calls and settlements by source"
        meaning="Paid calls, settled calls, settled USDC and distinct payers split by events.source — all four labels, never a subset."
        source="events where decision in (pay, settled)"
        meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "settled rows" }}
        note="A settlement is not filtered by events.source: the four labels state who caused each call — our loadgen, our probe, an operator agent, an unknown agent — so the aggregate says what it includes instead of implying outside demand."
      >
        {paidOk ? (
          <FigureGrid>
            <MoneyFigure
              id="money-paid-calls"
              value={paidValue}
              label={paidNote}
              split={provenanceSplitRows(paidCounts, formatInteger)}
            />
          </FigureGrid>
        ) : (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            {paidNote} ({MONEY_FAILURE[data.paid.state] ?? MONEY_FAILURE.unreachable})
          </p>
        )}
        <AdminTable head={["Source", "Paid calls", "Settled calls", "USDC", "Payers"]} numeric={["Paid calls", "Settled calls", "USDC", "Payers"]}>
          {PROVENANCE_LABELS.map((label) => (
            <tr key={label} data-provenance-row={label}>
              <Cell label="Source">
                <EnumChip kind="source" value={label} />
              </Cell>
              <TextCell label="Paid calls" value={paidOk ? formatInteger(paidCounts[label]) : "unknown"} num />
              <TextCell label="Settled calls" value={formatInteger(data.provenance.counts[label])} num />
              <TextCell label="USDC" value={formatUsdc(data.provenance.usdc[label])} num />
              <TextCell label="Payers" value={formatInteger(data.provenance.payers[label])} num />
            </tr>
          ))}
        </AdminTable>
      </Panel>

      <Panel
        id="money-networks"
        title="Per-network split"
        meaning="Settled calls on each chain; amounts stay in the split above rather than on a second axis."
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "settled rows" }}
      >
        {data.byNetwork.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            the settled rows in this window state no network
          </p>
        ) : (
          <AdminTable head={["Network", "Settled calls"]} numeric={["Settled calls"]}>
            {data.byNetwork.map((row) => (
              <tr key={row.key}>
                <TextCell label="Network" value={networkLabel(row.key)} title={NETWORK_NAME[networkLabel(row.key)] ?? row.key} />
                <TextCell label="Settled calls" value={String(row.count)} num />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="money-last-five"
        wide
        title="Last five settlements"
        meaning="The five most recent settled rows, with the source label each carries. Addresses and hashes are shortened for width; the full value is in the cell tooltip."
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.lastFive.length, nLabel: "rows shown" }}
      >
        <AdminTable head={["When", "USDC", "Payer", "Network", "Tx"]} numeric={["USDC"]}>
          {data.lastFive.map((row) => {
            const href = txLink(row.network, row.txHash);
            const payer = row.payer ? `${row.payer.slice(0, 6)}…${row.payer.slice(-4)}` : "not recorded";
            return (
              <tr key={`${row.ts}-${row.txHash ?? row.payer ?? "row"}`}>
                <TextCell label="When" value={formatNzt(row.ts)} />
                <TextCell label="USDC" value={row.amountUsdc === null ? UNREADABLE : formatUsdc(row.amountUsdc)} mono num />
                <Cell label="Payer" title={row.payer ?? "the row carries no payer"}>
                  <span className="admin-cell-mono">{payer}</span>{" "}
                  <EnumChip kind="source" value={normalizeSource(row.source)} />
                </Cell>
                <TextCell label="Network" value={networkLabel(row.network)} title={row.network ?? "the row states no network"} />
                <Cell label="Tx" title={row.txHash ?? undefined}>
                  {row.txHash ? (
                    href ? (
                      <a href={href} rel="noreferrer noopener" target="_blank">
                        {row.txHash.slice(0, 10)}…
                      </a>
                    ) : (
                      `${row.txHash.slice(0, 10)}…`
                    )
                  ) : (
                    "no tx hash"
                  )}
                </Cell>
              </tr>
            );
          })}
        </AdminTable>
        {data.lastFive.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            no settled row was returned for this window
          </p>
        ) : (
          <>
            <p className="admin-label" style={{ margin: "var(--admin-gap-2) 0 0" }}>
              Last five USDC by source
            </p>
            <ProvenanceSplit
              id="money-last-five"
              rows={provenanceSplitRows(lastFiveUsdc, formatUsdc)}
              label="Last five settlements USDC by source"
            />
          </>
        )}
      </Panel>
    </PanelGrid>
  );
}

export async function MoneyTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <MoneyView data={fixtureMoney(window)} />;
  const data = await readMoney(window);
  return <MoneyView data={data} />;
}

/** Exported for the fixture tests: the pure summary, so an empty read and a failed read differ without a database. */
export { summariseMoney };

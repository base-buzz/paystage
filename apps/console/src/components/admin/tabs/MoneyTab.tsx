import { AbsenceBanner, AdminTable, Cell, EmptyTab, EnumChip, Figure, FigureGrid, Panel, PanelGrid, TextCell } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatInteger, formatNzt, formatUsdc } from "@/lib/admin-format";
import { readMoney, summariseMoney, type MoneyData } from "@/lib/admin-money";
import { UNREADABLE } from "@/lib/numeric";
import { adminFixtureMode, fixtureMoney } from "@/lib/admin-fixtures";

/**
 * `?tab=money` — settlements in the page's window, from `events` where `decision = 'settled'`.
 *
 * There is no separate settlements table. The `events` row is the same row the Now tab counts as
 * "USDC settled"; this tab reads its `payer`, `network` and `tx_hash` too. **The stop rule is
 * literal**: if the table cannot be read, the tab says so once and ships no other number; if the
 * window holds no settled row, it says that once instead of printing the same sentence in five cards.
 *
 * A tx link is only offered for a network whose explorer is known (Base mainnet and Base Sepolia);
 * for anything else the hash is printed without a link rather than pointed at the wrong chain.
 */

const MONEY_FAILURE: Record<string, string> = {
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

export function MoneyView({ data }: { data: MoneyData }) {
  const window: OverviewWindow = data.window;
  const source = "events where decision = settled";
  const n = data.read.n;

  if (data.read.state !== "ok") {
    return (
      <AbsenceBanner
        source="Settlements · events"
        what={`${MONEY_FAILURE[data.read.state] ?? MONEY_FAILURE.unreachable}. Settlement count and value, unique payers, the per-network and per-source splits and the last five settlements would be filled from it.`}
      />
    );
  }

  if (data.count === 0) {
    return (
      <EmptyTab
        id="money-empty"
        title="No settlements in this window"
        meaning={`The query returned no settled row in the ${window} window, so there is no count, payer, network or source split to show.`}
      />
    );
  }

  return (
    <PanelGrid>
      <Panel
        id="money-settlements"
        title="Settlements in the window"
        meaning="How many calls settled, and the USDC value they moved."
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note={[
          data.read.truncated ? `the read hit its cap, so count and volume are floors over ${formatInteger(n ?? 0)} rows` : null,
          data.unreadableAmounts > 0
            ? `${formatInteger(data.unreadableAmounts)} settled row(s) carry an unreadable amount and are not in the volume`
            : null,
        ]
          .filter(Boolean)
          .join("; ") || undefined}
      >
        <FigureGrid>
          <Figure value={formatInteger(data.count ?? 0)} label="settled calls" />
          <Figure
            value={data.volumeUsdc === null ? UNREADABLE : `${formatUsdc(data.volumeUsdc)} USDC`}
            label="value settled"
          />
        </FigureGrid>
      </Panel>

      <Panel
        id="money-unique-payers"
        title="Unique payers"
        meaning="Distinct payer wallets behind those settlements."
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note={
          data.read.payersMissing && data.read.payersMissing > 0
            ? `${formatInteger(data.read.payersMissing)} settled row(s) carry no payer, so they are counted as settlements but not as payers`
            : undefined
        }
      >
        <Figure value={formatInteger(data.uniquePayers ?? 0)} label="distinct payer wallets (a wallet is not a buyer)" />
      </Panel>

      <Panel
        id="money-networks"
        title="Per-network split"
        meaning="Settled calls on each chain."
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
      >
        {data.byNetwork.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            the settled rows in this window state no network
          </p>
        ) : (
          <AdminTable head={["Network", "Settled calls"]}>
            {data.byNetwork.map((row) => (
              <tr key={row.key}>
                <TextCell label="Network" value={networkLabel(row.key)} title={NETWORK_NAME[networkLabel(row.key)] ?? row.key} />
                <TextCell label="Settled calls" value={String(row.count)} />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="money-sources"
        title="What the aggregate includes"
        meaning="Settled calls split by events.source — who caused each call, not whether it was worthwhile."
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note="A settlement is not filtered by events.source: the split names who caused each call — our loadgen, our probe, an operator agent, an unknown agent, or a test — so the aggregate states what it includes instead of implying every call was an outside payer."
      >
        {data.bySource.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            the settled rows in this window state no source
          </p>
        ) : (
          <AdminTable head={["Source", "Settled calls"]}>
            {data.bySource.map((row) => (
              <tr key={row.key}>
                <Cell label="Source">
                  <EnumChip kind="source" value={row.key} />
                </Cell>
                <TextCell label="Settled calls" value={String(row.count)} />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="money-last-five"
        title="Last five settlements"
        meaning="The five most recent settled rows, with the transaction they settled in."
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.lastFive.length, nLabel: "rows shown" }}
      >
        <AdminTable head={["When", "USDC", "Payer", "Network", "Tx"]}>
          {data.lastFive.map((row) => {
            const href = txLink(row.network, row.txHash);
            const payer = row.payer ? `${row.payer.slice(0, 6)}…${row.payer.slice(-4)}` : "not recorded";
            return (
              <tr key={`${row.ts}-${row.txHash ?? row.payer ?? "row"}`}>
                <TextCell label="When" value={formatNzt(row.ts)} />
                <TextCell label="USDC" value={row.amountUsdc === null ? UNREADABLE : formatUsdc(row.amountUsdc)} mono />
                <TextCell label="Payer" value={payer} title={row.payer ?? "the row carries no payer"} mono />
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
        {data.lastFive.length === 0 && (
          <p className="admin-meta" style={{ margin: 0 }}>
            no settled row was returned for this window
          </p>
        )}
      </Panel>
    </PanelGrid>
  );
}

export async function MoneyTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <MoneyView data={{ ...fixtureMoney(), window }} />;
  const data = await readMoney(window);
  return <MoneyView data={data} />;
}

/** Exported for the fixture tests: the pure summary, so an empty read and a failed read differ without a database. */
export { summariseMoney };

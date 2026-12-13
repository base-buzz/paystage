import { AdminTable, Figure, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatInteger, formatNzt, formatUsdc } from "@/lib/admin-format";
import { readMoney, summariseMoney, type MoneyData } from "@/lib/admin-money";

/**
 * `?tab=money` — settlements in the page's window, from `events` where `decision = 'settled'`.
 *
 * There is no separate settlements table. The `events` row is the same row the Now tab counts as
 * "USDC settled"; this tab reads its `payer`, `network` and `tx_hash` too. **The stop rule is
 * literal**: if the table cannot be read, every panel renders "not instrumented" with the reason and
 * no other number. A window with no settled rows renders words, not four zeros.
 *
 * A tx link is only offered for a network whose explorer is known (Base mainnet and Base Sepolia);
 * for anything else the hash is printed without a link rather than pointed at the wrong chain.
 */

const MONEY_FAILURE: Record<string, string> = {
  not_configured: "the events table is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "the events table needs a service key the Worker does not have",
  forbidden: "the events table refused the read (401/403)",
  unreachable: "the events table did not answer",
};

function txLink(network: string | null, hash: string | null): string | null {
  if (!hash) return null;
  if (network === "eip155:8453") return `https://basescan.org/tx/${hash}`;
  if (network === "eip155:84532") return `https://sepolia.basescan.org/tx/${hash}`;
  return null;
}

function notInstrumented(data: MoneyData): string | null {
  if (data.read.state === "ok") return null;
  return `Settlements are not instrumented on this deployment: ${MONEY_FAILURE[data.read.state] ?? MONEY_FAILURE.unreachable}`;
}

function emptyWindow(data: MoneyData): boolean {
  return data.read.state === "ok" && data.count === 0;
}

const EMPTY = "no settlements in this window";

export function MoneyView({ data }: { data: MoneyData }) {
  const absence = notInstrumented(data);
  const empty = emptyWindow(data);
  const window: OverviewWindow = data.window;
  const source = "events where decision = settled";
  const n = data.read.n;

  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
      <Panel
        id="money-settlements"
        title="Settlements in the window"
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note={data.read.truncated ? `the read hit its cap, so count and volume are floors over ${formatInteger(n ?? 0)} rows` : undefined}
        absence={absence ?? (empty ? `${EMPTY} — the query returned no settled row` : null)}
      >
        <FigureGrid>
          <Figure value={formatInteger(data.count ?? 0)} label="settled calls" />
          <Figure value={`${formatUsdc(data.volumeUsdc ?? 0)} USDC`} label="value settled" />
        </FigureGrid>
      </Panel>

      <Panel
        id="money-unique-payers"
        title="Unique payers"
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note={
          data.read.payersMissing && data.read.payersMissing > 0
            ? `${formatInteger(data.read.payersMissing)} settled row(s) carry no payer, so they are counted as settlements but not as payers`
            : undefined
        }
        absence={absence ?? (empty ? EMPTY : null)}
      >
        <Figure value={formatInteger(data.uniquePayers ?? 0)} label="distinct payer wallets (a wallet is not a buyer)" />
      </Panel>

      <Panel
        id="money-networks"
        title="Per-network split"
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        absence={absence ?? (empty ? EMPTY : null)}
      >
        {data.byNetwork.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the settled rows in this window state no network
          </p>
        ) : (
          <AdminTable head={["Network", "Settled calls"]}>
            {data.byNetwork.map((row) => (
              <tr key={row.key}>
                <td>{row.key}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="money-sources"
        title="What the aggregate includes (events.source)"
        source={source}
        meta={{ asOf: data.read.asOf, window, n, nLabel: "settled rows" }}
        note="A settlement is not filtered by `events.source`: the split names who caused each call — our loadgen, our probe, an operator agent, an unknown agent, or a test — so the aggregate states what it includes instead of implying every call was an outside payer."
        absence={absence ?? (empty ? EMPTY : null)}
      >
        {data.bySource.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the settled rows in this window state no source
          </p>
        ) : (
          <AdminTable head={["Source", "Settled calls"]}>
            {data.bySource.map((row) => (
              <tr key={row.key}>
                <td>{row.key}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="money-last-five"
        title="Last five settlements"
        source={source}
        meta={{ asOf: data.read.asOf, window, n: data.lastFive.length, nLabel: "rows shown" }}
        absence={absence ?? (empty ? EMPTY : null)}
      >
        {data.lastFive.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            {EMPTY}
          </p>
        ) : (
          <AdminTable head={["When", "USDC", "Payer", "Network", "Tx"]}>
            {data.lastFive.map((row) => {
              const href = txLink(row.network, row.txHash);
              return (
                <tr key={`${row.ts}-${row.txHash ?? row.payer ?? "row"}`}>
                  <td>{formatNzt(row.ts)}</td>
                  <td>{formatUsdc(row.amountUsdc)}</td>
                  <td>{row.payer ? `${row.payer.slice(0, 6)}…${row.payer.slice(-4)}` : "not recorded"}</td>
                  <td>{row.network ?? "not stated"}</td>
                  <td>
                    {row.txHash ? (
                      href ? (
                        <a href={href} rel="noreferrer noopener" target="_blank">
                          {row.txHash.slice(0, 10)}…
                        </a>
                      ) : (
                        `${row.txHash.slice(0, 10)}… (no explorer mapped for this network)`
                      )
                    ) : (
                      "no tx hash"
                    )}
                  </td>
                </tr>
              );
            })}
          </AdminTable>
        )}
      </Panel>
    </div>
  );
}

export async function MoneyTab({ window }: { window: OverviewWindow }) {
  const data = await readMoney(window);
  return <MoneyView data={data} />;
}

/** Exported for the fixture tests: the pure summary, so an empty read and a failed read differ without a database. */
export { summariseMoney };

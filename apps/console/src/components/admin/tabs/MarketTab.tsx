import { AdminTable, Figure, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import { formatDay, formatInteger, formatUsdc } from "@/lib/admin-format";
import { buildMarket, readMarket, sellerSourceLine, type MarketData } from "@/lib/admin-market";

/**
 * `?tab=market` — the four market facts the console already publishes, on one screen.
 *
 * Every figure is imported from the module that already derives it (`market-payees`,
 * `provider-resources`, `market-observatory.generated.json`), so this tab is a **frame**, not a second
 * measurement. The observatory's "X of Y hosts had a settlement in the window" line is produced by
 * `observatoryWindowSpread()`, the same capture and arithmetic the public market tab prints.
 *
 * The page's time control does not window these figures: each is a dated capture, not a trailing
 * series. The panel's `window` field says what the capture's own window was, and the as-of is the
 * capture's date — never today's clock.
 */

export function MarketView({ data }: { data: MarketData }) {
  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
      <Panel
        id="market-sellers"
        title="Sellers measured"
        source="market-payees.generated.json"
        meta={{ asOf: data.sellers.asOf, window: "distinct payout payees (no time window)", n: data.sellers.n, nLabel: "joined hosts" }}
        note={sellerSourceLine()}
      >
        {data.sellers.value === null ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the payee artefact reports no distinct-payee count
          </p>
        ) : (
          <Figure value={formatInteger(data.sellers.value)} label="distinct payout payees" />
        )}
      </Panel>

      <Panel
        id="market-hosts-402"
        title="Hosts serving a 402"
        source="provider-resources.generated.json"
        meta={{ asOf: data.hosts402.asOf, window: "priced hosts (no time window)", n: data.hosts402.n, nLabel: "hosts measured" }}
        note="A priced host is one with at least one priced endpoint in the observatory's per-provider detail; this is a host count, not a call count."
      >
        {data.hosts402.value === null ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the provider-resources artefact reports no priced-host count
          </p>
        ) : (
          <Figure value={formatInteger(data.hosts402.value)} label="priced hosts" />
        )}
      </Panel>

      <Panel
        id="market-median-price"
        title="Median price"
        source="provider-resources.generated.json · distribution"
        meta={{ asOf: data.median.asOf, window: "priced hosts (no time window)", n: data.median.n, nLabel: "priced hosts" }}
        note="Median of the cheapest advertised call per priced host, nearest-rank (never interpolated); p90 is printed beside it so one operator cannot be mistaken for the market."
      >
        {data.median.p50Usd === null ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the artefact states no p50 for this population
          </p>
        ) : (
          <FigureGrid>
            <Figure value={`$${formatUsdc(data.median.p50Usd)}`} label="median cheapest call (p50)" />
            <Figure
              value={data.median.p90Usd === null ? "not reported" : `$${formatUsdc(data.median.p90Usd)}`}
              label="p90 cheapest call"
            />
          </FigureGrid>
        )}
      </Panel>

      <Panel
        id="market-window-spread"
        title="The observatory's window line"
        source="market-observatory.generated.json · the market tab's own derivation"
        meta={{ asOf: data.windowSpread.asOf, window: data.windowSpread.window, n: data.windowSpread.n, nLabel: "hosts in the capture" }}
      >
        <p style={{ margin: 0 }}>{data.windowSpread.statement}</p>
      </Panel>

      <Panel
        id="market-captures"
        title="Capture dates"
        source="the three artifacts above"
        meta={{ asOf: data.readAt, window: "as read", n: 3, nLabel: "captures" }}
        note="A figure is only as fresh as its capture. These are the dates the tab read, not a claim that the market moved today."
      >
        <AdminTable head={["Figure", "Capture"]}>
          <tr>
            <td>distinct payees</td>
            <td>{formatDay(data.sellers.asOf)}</td>
          </tr>
          <tr>
            <td>priced hosts</td>
            <td>{formatDay(data.hosts402.asOf)}</td>
          </tr>
          <tr>
            <td>observatory window line</td>
            <td>{formatDay(data.windowSpread.asOf)}</td>
          </tr>
        </AdminTable>
      </Panel>
    </div>
  );
}

export async function MarketTab() {
  const data = await readMarket();
  return <MarketView data={data} />;
}

/** Exported for the fixture test: the pure build the reader uses, with no clock. */
export { buildMarket };

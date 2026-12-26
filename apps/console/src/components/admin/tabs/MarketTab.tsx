import { AdminTable, Figure, FigureGrid, Panel, PanelGrid, TextCell } from "@/components/admin/tabs/parts";
import { formatDay, formatInteger, formatUsdc } from "@/lib/admin-format";
import { buildMarket, readMarket, sellerSourceLine, type MarketData } from "@/lib/admin-market";
import { adminFixtureMode, fixtureMarket } from "@/lib/admin-fixtures";
import { MARKET_DENOMINATOR_KINDS, MARKET_DENOMINATOR_LABELS } from "@/lib/market-population";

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
    <PanelGrid>
      <Panel
        id="market-sellers"
        title="Sellers measured"
        meaning="Distinct payout payees the payee sweep found across joined hosts."
        source="market-payees.generated.json"
        meta={{ asOf: data.sellers.asOf, window: "distinct payout payees (no time window)", n: data.sellers.n, nLabel: "joined hosts" }}
        note={sellerSourceLine()}
      >
        {data.sellers.value === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            the payee artefact reports no distinct-payee count
          </p>
        ) : (
          <Figure value={formatInteger(data.sellers.value)} label="distinct payout payees" />
        )}
      </Panel>

      <Panel
        id="market-population"
        title="The three market denominators"
        meaning="The probe population, the answered-402 population and the real-payee population; every share names its own denominator and window."
        source="market-population.generated.json · 2026-12-06 host sweep"
        meta={{
          asOf: data.population.measuredOn,
          window: data.population.window,
          n: data.population.probed,
          nLabel: "probed hosts",
        }}
        note={`${formatInteger(data.population.never402)} probed hosts never returned a 402 (all null payTo); ${formatInteger(data.population.null402)} answered 402 with a null payTo; ${data.population.zeroAddresses.length} zero-address rows excluded from realPayee (${data.population.zeroAddresses.join(", ")}).`}
        wide
      >
        <dl className="admin-population-definitions">
          {MARKET_DENOMINATOR_KINDS.map((kind) => (
            <div key={kind} data-market-denominator={kind} data-denominator-value={data.population[kind]}>
              <dt>
                <code>{kind}</code> — {formatInteger(data.population[kind])} {MARKET_DENOMINATOR_LABELS[kind]}
              </dt>
              <dd>{data.population.definitions[kind]}</dd>
            </div>
          ))}
        </dl>
        <ul className="admin-population-shares">
          {data.population.shares.map((share) => (
            <li key={share.id}>
              <span
                data-market-share
                data-share-id={share.id}
                data-share-numerator={share.numerator}
                data-share-pct={share.pct}
                data-denominator-kind={share.denominatorKind}
                data-denominator-value={share.denominator}
                data-window={share.window}
              >
                {share.label}: {share.pct} of {formatInteger(share.denominator)}{" "}
                {MARKET_DENOMINATOR_LABELS[share.denominatorKind]} ({share.window})
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel
        id="market-hosts-402"
        title="Hosts serving a 402"
        meaning="Priced hosts in the provider capture — a host count, not a call count."
        source="provider-resources.generated.json"
        meta={{ asOf: data.hosts402.asOf, window: "priced hosts (no time window)", n: data.hosts402.n, nLabel: "hosts measured" }}
        note="A priced host is one with at least one priced endpoint in the observatory's per-provider detail."
      >
        {data.hosts402.value === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            the provider-resources artefact reports no priced-host count
          </p>
        ) : (
          <Figure value={formatInteger(data.hosts402.value)} label="priced hosts" />
        )}
      </Panel>

      <Panel
        id="market-median-price"
        title="Median price"
        meaning="The middle cheapest advertised call, with p90 beside it."
        source="provider-resources.generated.json · distribution"
        meta={{ asOf: data.median.asOf, window: "priced hosts (no time window)", n: data.median.n, nLabel: "priced hosts" }}
        note="Median of the cheapest advertised call per priced host, nearest-rank (never interpolated); p90 is printed beside it so one operator cannot be mistaken for the market."
      >
        {data.median.p50Usd === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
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
        title="Settlement coverage"
        meaning="The observatory's own line for how many hosts settled in its capture window."
        source="market-observatory.generated.json · the market tab's own derivation"
        meta={{ asOf: data.windowSpread.asOf, window: data.windowSpread.window, n: data.windowSpread.n, nLabel: "hosts in the capture" }}
      >
        <p className="admin-statement" style={{ margin: 0 }}>
          <span
            data-market-share
            data-share-id="observatory-window-spread"
            data-share-numerator={data.windowSpread.share?.numerator}
            data-share-pct={data.windowSpread.share?.pct}
            data-denominator-kind={data.windowSpread.share?.denominatorKind}
            data-denominator-value={data.windowSpread.share?.denominator}
            data-window={data.windowSpread.share?.window}
          >
            {data.windowSpread.statement}
          </span>
        </p>
      </Panel>

      <Panel
        id="market-captures"
        title="Capture dates"
        meaning="The date each figure above was captured — not a claim that the market moved today."
        source="the three artifacts above"
        meta={{ asOf: data.readAt, window: "as read", n: 3, nLabel: "captures" }}
      >
        <AdminTable head={["Figure", "Capture"]}>
          <tr>
            <TextCell label="Figure" value="distinct payees" />
            <TextCell label="Capture" value={formatDay(data.sellers.asOf)} />
          </tr>
          <tr>
            <TextCell label="Figure" value="priced hosts" />
            <TextCell label="Capture" value={formatDay(data.hosts402.asOf)} />
          </tr>
          <tr>
            <TextCell label="Figure" value="observatory window line" />
            <TextCell label="Capture" value={formatDay(data.windowSpread.asOf)} />
          </tr>
        </AdminTable>
      </Panel>
    </PanelGrid>
  );
}

export async function MarketTab() {
  if (adminFixtureMode()) return <MarketView data={fixtureMarket()} />;
  const data = await readMarket();
  return <MarketView data={data} />;
}

/** Exported for the fixture test: the pure build the reader uses, with no clock. */
export { buildMarket };

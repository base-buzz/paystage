import { BarChart } from "@/components/admin/BarChart";
import { AbsenceBanner, AdminTable, Cell, EmptyTab, Figure, FigureGrid, Panel, PanelGrid, TextCell, clipCell } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt, formatSpendUsd } from "@/lib/admin-format";
import { readSpend, SPEND_DAYS, SPEND_KNOWN_MISSING, SPEND_SOURCES, type SpendData, type SpendDay } from "@/lib/admin-spend";
import { adminFixtureMode, fixtureSpend } from "@/lib/admin-fixtures";

/**
 * `?tab=spend` — what our own model calls cost, from `loop.spend` (#1216).
 *
 * **The number and its scope ship together.** The today card prints the total and, on the same row, the
 * sentence that says `N calls · M unpriced · excludes agent turns`. A total without that sentence reads as
 * the bill, and it is not the bill: #1233 tracks the missing agent-turn rows, which are where the tokens go.
 * The footer names the five sources the ledger includes and the two it cannot see yet.
 *
 * **Null is not zero.** A day with no priced row shows `— (unpriced)`; a day with no row at all shows a bar
 * with no money and the word "none"; an empty table is `No spend recorded`, never `$0.00`. `0` only ever
 * means a call the provider quoted as free.
 *
 * The daily bars are the page's existing `BarChart`, because seven labelled amounts are a comparison, not
 * an axis. They are UTC days, matching the ledger; the as-of times are converted to NZ for the reader.
 */

const SPEND_FAILURE: Record<string, string> = {
  not_configured: "The spend ledger is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "The spend ledger needs a service key this Worker does not have",
  forbidden: "The spend ledger refused the read (401/403)",
  unreachable: "The spend ledger view did not answer",
};

/** `Dec 08` — the day part of a UTC bucket, in the reader's locale. */
function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-NZ", { month: "short", day: "2-digit", timeZone: "UTC" }).format(d);
}

/** The days a bar is drawn for: priced money as the bar, but the label never turns "unknown" into "$0.00". */
function barRows(days: readonly SpendDay[]) {
  return days.map((day) => ({
    key: dayLabel(day.day),
    // Micro-dollars as the bar's count: a $0.00042 day against a $0.000015 day must compare as 420:15,
    // not as two invisible fractions of a $1 axis.
    count: day.usd === null ? 0 : Math.round(day.usd * 1_000_000),
    display:
      day.usd !== null
        ? formatSpendUsd(day.usd)
        : day.calls === 0
          ? "none"
          : `${day.unpriced} unpriced`,
  }));
}

/** The sentence that has to travel with the number. */
export function spendCoverage(day: SpendDay): string {
  return `${formatInteger(day.calls)} ${day.calls === 1 ? "call" : "calls"} · ${formatInteger(day.unpriced)} unpriced · excludes agent\u00a0turns`;
}

/** A day with calls but no priced row is unknown, not free; a day with no calls is a different sentence again. */
function todayValue(day: SpendDay): string {
  if (day.calls === 0) return "— (no calls today)";
  return formatSpendUsd(day.usd);
}

export function SpendView({ data }: { data: SpendData }) {
  if (data.read.state !== "ok") {
    return (
      <AbsenceBanner
        source="loop.spend"
        what={`${SPEND_FAILURE[data.read.state] ?? SPEND_FAILURE.unreachable}. The today total, the ${SPEND_DAYS}-day daily bars, the per-model split and the unpriced count would all be read from it.`}
      />
    );
  }

  if (data.totalCalls === 0) {
    return (
      <EmptyTab
        id="spend-empty"
        title="No spend recorded"
        meaning={`The ledger was readable and returned no row in the last ${SPEND_DAYS} days. That is "nothing recorded", not a zero bill — and it still excludes agent turns and direct vision calls, which this ledger cannot see yet.`}
      />
    );
  }

  const quoteAgeHours =
    data.pricingReadAt === null
      ? null
      : Math.max(0, Math.round((Date.parse(data.readAt) - Date.parse(data.pricingReadAt)) / 3_600_000));

  return (
    <PanelGrid>
      <Panel
        id="spend-today"
        title="Spend today"
        meaning="What the ledger recorded for model calls since 00:00 UTC today, with what that total does not include."
        source="loop.spend · today (UTC)"
        meta={{ asOf: data.read.asOf, window: "today (UTC)", n: data.today.calls, nLabel: "calls" }}
        note="A floor, not a bill. The priced total covers only the rows the ledger holds; agent turns are not in this total yet."
      >
        <div data-spend-total-row style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-2)", flexWrap: "wrap" }}>
          <Figure value={todayValue(data.today)} label={`spend today · ${data.today.day} UTC`} />
          <p data-spend-coverage style={{ margin: 0, fontVariantNumeric: "tabular-nums" }}>
            {spendCoverage(data.today)}
          </p>
        </div>
        <FigureGrid>
          <Figure value={formatSpendUsd(data.totalUsd)} label={`priced spend · last ${SPEND_DAYS} days`} />
          <Figure value={`${formatInteger(data.unpricedTotal)} unpriced`} label={`unpriced calls · last ${SPEND_DAYS} days`} />
        </FigureGrid>
      </Panel>

      <Panel
        id="spend-daily"
        title={`Last ${SPEND_DAYS} days, day by day`}
        meaning="Priced spend per UTC day. A day whose rows are all unpriced is labelled unpriced, not drawn as free."
        source="loop.spend · priced rows only"
        meta={{ asOf: data.read.asOf, window: `${SPEND_DAYS}d (UTC)`, n: data.totalCalls, nLabel: "calls" }}
        note={[
          `Bars scale to the largest day in the window, ${formatSpendUsd(Math.max(...data.days.map((day) => day.usd ?? 0)))}.`,
          data.unpricedTotal > 0
            ? `${formatInteger(data.unpricedTotal)} of ${formatInteger(data.totalCalls)} calls in this window are unpriced and are not in the bars.`
            : null,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <BarChart
          title=""
          bare
          data={barRows(data.days)}
          emptyText="no spend recorded in these seven days"
        />
        <div
          data-spend-axis
          className="admin-meta"
          style={{ display: "flex", justifyContent: "space-between", gap: "var(--admin-gap-2)", margin: 0 }}
        >
          <span>$0</span>
          <span>{formatSpendUsd(Math.max(...data.days.map((day) => day.usd ?? 0)))} = longest bar</span>
        </div>
      </Panel>

      <Panel
        id="spend-models"
        title="By model"
        meaning="Calls, tokens and priced money per provider/model. Unpriced calls are counted in their own column."
        source="loop.spend · grouped by provider/model"
        meta={{ asOf: data.read.asOf, window: `${SPEND_DAYS}d (UTC)`, n: data.models.length, nLabel: "models" }}
        note="A model's priced money sums only its priced calls. The unpriced count beside it is not zero, it is unknown."
      >
        <AdminTable
          head={["Model", "Calls", "Tokens in", "Tokens out", "Priced USD", "Unpriced"]}
          numeric={["Calls", "Tokens in", "Tokens out", "Priced USD", "Unpriced"]}
        >
          {data.models.map((model) => (
            <tr key={`${model.provider}/${model.model}`}>
              <Cell label="Model" title={`${model.provider}/${model.model}`}>
                <span data-cell="mono" style={{ display: "block" }}>
                  {clipCell(model.model).text}
                </span>
                <span className="admin-cell-sub" style={{ display: "block" }}>
                  {model.provider}
                </span>
              </Cell>
              <TextCell label="Calls" value={formatInteger(model.calls)} num />
              <TextCell label="Tokens in" value={formatInteger(model.tokensIn)} num />
              <TextCell label="Tokens out" value={formatInteger(model.tokensOut)} num />
              <TextCell label="Priced USD" value={formatSpendUsd(model.usd)} mono num />
              <TextCell label="Unpriced" value={`${formatInteger(model.unpriced)} unpriced`} num />
            </tr>
          ))}
        </AdminTable>
      </Panel>

      <Panel
        id="spend-coverage"
        title="What the total includes"
        meaning="The sources this ledger covers, the calls it cannot see yet, and when the prices behind it were quoted."
        source="loop.spend · coverage"
        meta={{ asOf: data.read.asOf, window: `${SPEND_DAYS}d (UTC)`, n: data.totalCalls, nLabel: "calls" }}
        note={
          data.read.truncated
            ? `the read hit its cap over ${formatInteger(data.read.n ?? 0)} rows, so every total on this tab is a floor`
            : undefined
        }
      >
        <div data-spend-sources style={{ display: "grid", gap: "var(--admin-gap-2)" }}>
          <p style={{ margin: 0 }}>
            <span className="admin-label">Included sources</span>{" "}
            {data.bySource.map((source, index) => (
              <span key={source.key} data-spend-source={source.key}>
                {index > 0 ? " · " : ""}
                {source.key} {formatInteger(source.count)}
              </span>
            ))}
            {SPEND_SOURCES.every((source) => data.bySource.some((row) => row.key === source)) ? null : (
              <span> · unknown 0</span>
            )}
          </p>
          <p style={{ margin: 0 }} data-spend-missing>
            <span className="admin-label">Known missing</span> {SPEND_KNOWN_MISSING.join(", ")}.
          </p>
          <p style={{ margin: 0 }} data-spend-missing-sentence>
            <strong>agent turns are not in this total yet.</strong>
          </p>
          <p style={{ margin: 0 }} data-spend-pricing>
            <span className="admin-label">Prices</span>{" "}
            {data.pricingReadAt
              ? `quoted ${formatNzt(data.pricingReadAt)}${quoteAgeHours === null ? "" : ` (${quoteAgeHours}h old)`}`
              : "no row in this window quotes a price"}
            {data.pricingStale ? (
              <strong data-spend-pricing-stale>
                {" "}
                — stale: a call priced after the quoted window expires is recorded unpriced, not guessed
              </strong>
            ) : null}
          </p>
        </div>
      </Panel>
    </PanelGrid>
  );
}

export async function SpendTab() {
  if (adminFixtureMode()) return <SpendView data={fixtureSpend()} />;
  return <SpendView data={await readSpend()} />;
}

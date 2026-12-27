import Link from "next/link";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import {
  BOARD_CATEGORY_LIST,
  CATEGORY_CAPTURE,
  STOCK_EQUITY_RWA,
  categoryHostName,
  categoryHostNetworkList,
  categoryHostNetworks,
  categoryVolumeSentence,
  formatCategoryCount,
  formatCategoryCounted,
  formatCategoryPrice,
  formatCategoryShare,
  formatCategoryTransfers,
  formatCategoryUsd,
  formatCategoryWallets,
  tokenizedEquityRows,
  type BoardCategory,
  type CategoryHostRow,
} from "@/lib/board-categories";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";
import {
  liveFlag,
  liveFlagLabel,
  liveFlagSentence,
  livenessLabel,
  livenessVerdict,
  type LiveFlag,
} from "@/lib/observatory-freshness";

/**
 * The category blocks on 402board's `/categories` page (#1271).
 *
 * Every count, volume, price, host and date comes from the committed `board-categories.generated.json`;
 * the component never types one. The two measured volumes (transfers and reported income) are rendered
 * as links to the observatory source with the capture date beside each, and the tokenized-equity
 * endpoint is called out by the name the capture gives it.
 */
function CategoryVolumes({ category, capture }: { category: BoardCategory; capture: typeof CATEGORY_CAPTURE }) {
  return (
    <div className="bs-cat-volumes" aria-label={`Measured volumes for ${category.label}`}>
      <a className="bs-cat-volume" href={capture.source} target="_blank" rel="noopener noreferrer">
        <span className="bs-cat-volume-value">{formatCategoryCount(category.totals.transfers7d)}</span>
        <span className="bs-cat-volume-label">transfers in {capture.windowDays} days</span>
        <span className="bs-cat-volume-date">
          observatory capture <time dateTime={capture.at}>{capture.at}</time>
        </span>
      </a>
      <a className="bs-cat-volume" href={capture.source} target="_blank" rel="noopener noreferrer">
        <span className="bs-cat-volume-value">{formatCategoryUsd(category.totals.income7dUsd)}</span>
        <span className="bs-cat-volume-label">{INFLOW_LABEL} in {capture.windowDays} days</span>
        <span className="bs-cat-volume-date">
          observatory capture <time dateTime={capture.at}>{capture.at}</time>
        </span>
      </a>
    </div>
  );
}

/**
 * The observatory's live flag with the age of its check (#1912 / R819, #1916 / R878); never a bare
 * verdict. A stale check is a confidence marker — `live (checked 30d ago)` stays live and dimmed,
 * never `down`/`dead`. A row is `down` only when a probe failed or the last check answered 5xx.
 */
function CategoryLiveness({ row }: { row: CategoryHostRow }) {
  const verdict = livenessVerdict(row.live, row.checkedAt, CATEGORY_CAPTURE.at, row.lastCheck);
  const flag = verdict.flag;
  const age =
    flag.ageDays === null ? null : flag.ageDays === 0 ? "same day" : flag.ageDays > 0 ? `${flag.ageDays}d old` : `${-flag.ageDays}d newer`;
  const flagLabel = liveFlagLabel(flag);
  const title = verdict.down
    ? `${flagLabel} · down: ${verdict.downReason === "probe-failed" ? "probe failed" : "last check 5xx"}`
    : flagLabel;
  return (
    <span
      className={`bs-cat-liveness${flag.state === "stale" ? " bs-cat-liveness-stale" : ""}${
        verdict.down ? " bs-cat-liveness-down" : ""
      }`}
      data-live-flag={flag.live === null ? "none" : flag.live ? "true" : "false"}
      data-check-state={flag.state}
      data-checked-at={flag.checkedOn ?? ""}
      data-check-age-days={flag.ageDays ?? ""}
      data-stale-check={flag.state === "stale" ? "true" : "false"}
      data-liveness-state={verdict.state}
      data-down-reason={verdict.downReason ?? ""}
      title={title}
    >
      <span className="bs-cat-liveness-flag">{livenessLabel(verdict)}</span>{" "}
      <span className="bs-cat-liveness-age">
        {flag.checkedOn ? `last checked ${flag.checkedOn}` : "no check date"}
        {age ? ` · ${age}` : ""}
      </span>
      {flag.state === "stale" ? (
        <span className="bs-cat-liveness-stale-badge" data-stale-check-badge="true">
          stale check
        </span>
      ) : null}
    </span>
  );
}

function CategoryHostList({ category }: { category: BoardCategory }) {
  const tokenized = new Set(category.tokenizedEquity.hosts.map((host) => host.toLowerCase()));
  return (
    <>
      <div className="bs-cat-cols" aria-hidden="true">
        <span>Host and name</span>
        <span>Networks and status</span>
        <span className="bs-cat-nums bs-cat-nums-head">
          <span>Price</span>
          <span>Transfers 7d</span>
          <span>Wallets 7d</span>
          <span>{INFLOW_LABEL} 7d</span>
        </span>
      </div>
      <ul className="bs-cat-hosts">
      {category.hosts.map((row) => (
        <li className="bs-cat-host" key={row.host}>
          <span className="bs-cat-host-main">
            <span className="bs-cat-host-line">
              <a className="bs-seller-host" href={`https://${row.host}`} rel="nofollow noopener">
                {row.host}
              </a>
              {tokenized.has(row.host.toLowerCase()) ? (
                <span className="bs-cat-badge">Tokenized equities</span>
              ) : null}
            </span>
            <span className="bs-seller-meta bs-cat-name">{categoryHostName(row)}</span>
          </span>
          <span className="bs-seller-meta bs-cat-network">
            <span className="bs-cat-chains">
              {categoryHostNetworkList(row).length > 0 ? (
                categoryHostNetworkList(row).map((network) => (
                  <span className="bs-cat-chain" key={network}>
                    {network}
                  </span>
                ))
              ) : (
                <span>networks not stated</span>
              )}
            </span>
            <CategoryLiveness row={row} />
          </span>
          <span className="bs-seller-num bs-cat-nums">
            <span>{formatCategoryPrice(row.priceUsd)}</span>
            <span>{formatCategoryTransfers(row.transfers7d)}</span>
            <span>{formatCategoryWallets(row.payers7d)}</span>
            <span>{formatCategoryUsd(row.income7dUsd)} {INFLOW_LABEL} 7d</span>
          </span>
        </li>
      ))}
      </ul>
    </>
  );
}

export function BoardCategories() {
  const tokenized = tokenizedEquityRows(STOCK_EQUITY_RWA);
  const livenessByHost = new Map<string, LiveFlag>();
  for (const category of BOARD_CATEGORY_LIST) {
    for (const row of category.hosts) {
      if (!livenessByHost.has(row.host)) {
        livenessByHost.set(row.host, liveFlag(row.live, row.checkedAt, CATEGORY_CAPTURE.at));
      }
    }
  }
  const livenessFlags = [...livenessByHost.values()];
  return (
    <>
      <p className="bs-prose bs-cat-intro">
        A category is a selection over the x402 Observatory&apos;s dated provider capture: rows whose host or
        name matches the category rule. The two volumes below are the observatory&apos;s reported multichain
        figures for the selected hosts — not our Base settlement index and not HTTP calls.{" "}
        <Link href="/method">How attribution works →</Link>
      </p>
      <p className="bs-prose" data-live-check-age data-check-age-not-risk>
        <strong>Read the flag with the age of its check.</strong> {liveFlagSentence(livenessFlags, CATEGORY_CAPTURE.at)}
      </p>

      {BOARD_CATEGORY_LIST.map((category) => (
        <section
          className="bs-section bs-cat"
          key={category.id}
          aria-labelledby={`cat-${category.id}`}
          data-category={category.id}
        >
          <div className="bs-cat-head">
            <p className="bs-eyebrow">
              Category · capture <time dateTime={CATEGORY_CAPTURE.at}>{CATEGORY_CAPTURE.at}</time>
            </p>
            <h2 className="bs-cat-title" id={`cat-${category.id}`}>
              {category.label}
            </h2>
            <p className="bs-cat-scope">
              {formatCategoryCounted(category.totals.hosts, "host")} · {formatCategoryShare(category, CATEGORY_CAPTURE)} of{" "}
              {formatCategoryCount(CATEGORY_CAPTURE.providers)} providers
            </p>
          </div>

          <p className="bs-prose">{category.definition}</p>
          <p className="bs-cat-volume-sentence">{categoryVolumeSentence(category, CATEGORY_CAPTURE)}</p>

          <CategoryVolumes category={category} capture={CATEGORY_CAPTURE} />

          {tokenized.length > 0 ? (
            <aside className="bs-callout bs-cat-tokenized" aria-labelledby="tokenized-equity-heading" data-tokenized-equity>
              <h3 id="tokenized-equity-heading">The tokenized-equity endpoint</h3>
              <ul className="bs-cat-tokenized-list">
                {tokenized.map((row) => (
                  <li key={row.host}>
                    <a className="bs-seller-host" href={`https://${row.host}`} rel="nofollow noopener">
                      {row.host}
                    </a>{" "}
                    — <strong>{categoryHostName(row)}</strong>
                    <span className="bs-cat-tokenized-meta">
                      {formatCategoryPrice(row.priceUsd)} cheapest call · {formatCategoryCounted(row.transfers7d, "transfer")} in{" "}
                      {CATEGORY_CAPTURE.windowDays} days · {categoryHostNetworks(row)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="bs-cat-note">
                This is the endpoint in the category whose name names tokenized equities; the other hosts sell
                stock, equity or RWA data.
              </p>
            </aside>
          ) : null}

          <h3 className="bs-cat-list-heading">Every host in the category</h3>
          <CategoryHostList category={category} />

          <p className="bs-cat-note" data-inflow-caveat>
            Transfers and {INFLOW_LABEL} are the observatory&apos;s reported 7-day figures (multichain) for each host,
            dated by the capture above. <strong>{INFLOW_LABEL}, not x402 revenue.</strong> {INFLOW_CAVEAT}. The transfer
            figure is a relative index — {TRANSFERS_INDEX_LABEL} — not a chain-verifiable transaction count or settled
            value. {INCOME_REPEAT_WARNING} A shared payout address reports the same USDC inflow
            on each host that advertises it; the category total is the sum of those per-host rows.{" "}
            <span data-transfers-definition>
              <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
            </span>
          </p>
        </section>
      ))}
    </>
  );
}

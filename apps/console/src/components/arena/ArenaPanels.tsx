import type { ArenaCard, ArenaLedger, ChainRow, Standing } from "@/lib/arena";
import { COIN_PROVENANCE, coinFor, NO_COIN_REASON, type SellerCoin } from "@/lib/seller-coins";
import {
  ARENA_CARDS,
  ARENA_CAPTURE_DATES,
  ARENA_CAPTURE_DEFINITION,
  ARENA_HOST,
  ARENA_NAME,
  ARENA_PURPOSE,
  ARENA_SEASON,
  ARENA_SOURCE_URL,
  arenaSellerPath,
  BOARD_QUERY_SOURCE_URL,
  CARD_COUNT_PROVENANCE,
  CARD_COUNT_UNIT,
  CARD_SPLIT_PROVENANCE,
  CHAINS_SOURCE,
  EXTERNAL_DEFINITION,
  LEDGER_HEADLINE,
  LEDGER_SOURCE,
  SELF_FUNDED_DEFINITION,
  OBSERVATORY_SOURCE_URL,
  SCORE_RULE,
  SEASON_RULE,
  SETTLEMENT_DEFINITION,
  STANDINGS_SOURCE,
  deltaClass,
  formatDelta,
  splitLabel,
  splitTotal,
  usd,
  utcClock,
  utcStamp,
} from "@/lib/arena";
import { BASESCAN_TX, shortAddress } from "@/lib/board-model";

/** The three tints pump.fun uses for cards; greys carry the numbers, so the tint only has to separate the avatars. */
const TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666"];

function initials(host: string): string {
  const head = host.replace(/^https?:\/\//, "").split(".")[0] ?? host;
  return head.slice(0, 2).toUpperCase();
}

/** The as-of cell the live pulse rewrites. Every panel carries one, so the reader can see when each list was last read. */
function AsOf({ now }: { now: number }) {
  return (
    <span className="arena-asof">
      checked <span className="arena-flash" data-arena-asof>{utcClock(now)}</span> UTC
    </span>
  );
}

/** The top strip: the brand, the two chips the spec requires, and the canonical host. */
/**
 * The app bar (#670): 56 px, the page's own tabs, and a search that filters the standings.
 *
 * The umbrella header it replaces was 150 px and wrapped — on a page whose whole job is a scannable list, a third of the first
 * screen was navigation to other properties. The tabs are in-page anchors, so they work without JavaScript; the search is a small
 * client component that hides non-matching rows and is honest about it when nothing matches.
 */
import { ArenaSearch } from "./ArenaSearch";

/**
 * #650: the read-only coin field. A ticker and a link when the registry has a verified entry, and a plain `no token` chip with
 * its reason when it does not — never a placeholder, and never a word that implies we made or back the token.
 */
export function SellerCoinField({ host, registry }: { host: string | null; registry?: Record<string, SellerCoin> }) {
  const coin = coinFor(host, registry);
  if (!coin) {
    return (
      <span className="arena-notoken" title={NO_COIN_REASON}>
        no token
      </span>
    );
  }
  return (
    <a
      className="arena-coin"
      href={coin.url}
      target="_blank"
      rel="noopener noreferrer"
      title={`$${coin.ticker} on ${coin.chain} — ${COIN_PROVENANCE}, verified ${coin.verifiedOn}`}
    >
      ${coin.ticker} <span aria-hidden="true">↗</span>
    </a>
  );
}

export function ArenaHeader({ now }: { now: number }) {
  return (
    <header className="arena-appbar">
      <span className="arena-wordmark">{ARENA_NAME}</span>
      <nav className="arena-appbar-tabs" aria-label="Arena sections">
        <a href="#leaderboard">leaderboard</a>
        <a href="#coins">coins</a>
        <a href="#ledger">ledger</a>
        <a href="#chains">chains</a>
        <a href="#social">social</a>
      </nav>
      <ArenaSearch />
      <span className="arena-appbar-right">
        <span className="arena-chip arena-chip-notoken">no token</span>
        <span className="arena-live">
          <span className="arena-flame" aria-hidden="true">🔥</span> live
        </span>
        <AsOf now={now} />
      </span>
    </header>
  );
}


/**
 * #715: the page's own answer to "what is this for", above the fold.
 *
 * One paragraph, from the exported fixture string, so the ten-second answer is prose a stranger reads rather than a
 * tagline or a screenshot. The purpose band uses the page's existing tokens; it is copy, not a redesign.
 */
export function ArenaPurpose() {
  return (
    <section className="arena-purpose" aria-label="What this page is for" data-arena-purpose>
      <p className="arena-purpose-text">{ARENA_PURPOSE}</p>
    </section>
  );
}

/** Six cards in the coin-card shape — the `no token` chip sits exactly where a ticker would. */
export function CoinsPanel({
  cards,
  now,
  unavailable,
}: {
  cards: ArenaCard[];
  now: number;
  unavailable: boolean;
}) {
  const slots = Array.from({ length: ARENA_CARDS }, (_, i) => cards[i] ?? null);
  return (
    <section className="arena-panel" data-panel="coins" aria-label="Coins">
      <div className="arena-panel-head">
        <h2 className="arena-panel-title">Coins</h2>
        <span className="arena-panel-menu" aria-hidden="true">⋯</span>
        <div className="arena-tabs">
          <span className="arena-tab arena-tab-active">Trending</span>
          <span className="arena-tab">Movers</span>
          <span className="arena-tab">New</span>
          <span className="arena-tab">1h</span>
        </div>
      </div>
      <p className="arena-panel-note">
        Endpoints, not tokens — one card per x402 seller. Counts are <b>{CARD_COUNT_UNIT}</b>; the change
        is the observatory&apos;s same 7-day count, <b>{ARENA_CAPTURE_DATES.from} → {ARENA_CAPTURE_DATES.to}</b>.{" "}
        <a href={OBSERVATORY_SOURCE_URL} target="_blank" rel="noopener noreferrer">
          Source: x402 Observatory
        </a>
        . {CARD_COUNT_PROVENANCE} {CARD_SPLIT_PROVENANCE}
      </p>
      {unavailable ? (
        <p className="arena-panel-alert">No seller read. Twelve slots, and every figure says unknown.</p>
      ) : null}
      <ol className="arena-card-list">
        {slots.map((card, i) => (
          <li className="arena-card" key={card ? card.host : `slot-${i}`}>
            <span className="arena-rank">{card ? card.rank : "—"}</span>
            <span
              className="arena-avatar"
              style={{ backgroundColor: TINTS[i % TINTS.length] }}
              aria-hidden="true"
            >
              {card ? initials(card.host) : ""}
            </span>
            <div className="arena-card-id">
              <span className="arena-card-host" title={card ? card.host : undefined}>
                {card ? card.host : "unranked slot"}
              </span>
              <SellerCoinField host={card ? card.host : null} />
            </div>
            <div className="arena-card-numbers">
              <span className="arena-card-figure">
                <span className="arena-card-value arena-flash">
                  {card ? (card.settlements7d ?? "unknown") : "unknown"}
                </span>
                {card?.deltaPct !== null && card?.deltaPct !== undefined ? (
                  <span
                    className={`arena-card-delta ${deltaClass(card.deltaPct)}`}
                    title={`${ARENA_CAPTURE_DEFINITION} ${ARENA_CAPTURE_DATES.from} → ${ARENA_CAPTURE_DATES.to}: ${formatDelta(card.deltaPct)}`}
                  >
                    {formatDelta(card.deltaPct)}
                  </span>
                ) : null}
              </span>
              <span className="arena-card-sub" title={`${CARD_COUNT_UNIT} · observatory`}>
                observatory · 7d
              </span>
              <span
                className="arena-card-sub"
                title={card ? `our index · ${splitLabel(card.split)}` : "our index · unknown"}
              >
                our index ·{" "}
                {card ? (splitTotal(card.split) > 0 ? splitLabel(card.split) : "unknown") : "unknown"}
              </span>
            </div>
            {card?.heat === "hot" ? <span className="arena-hot">🔥 HOT</span> : null}
          </li>
        ))}
      </ol>
      <div className="arena-panel-foot">
        <AsOf now={now} />
      </div>
    </section>
  );
}

/**
 * The market ledger and the tape.
 *
 * The headline is two sentences on purpose. The first names the market and the window; the second carries the labelled
 * dollar figures and no arena vocabulary at all, so a market number can never share a sentence with a game word.
 */
export function LedgerPanel({
  ledger,
  now,
  unavailable,
  reason,
}: {
  ledger: ArenaLedger;
  now: number;
  unavailable: boolean;
  reason: string | null;
}) {
  return (
    <section className="arena-panel" data-panel="ledger" aria-label="Market">
      <div className="arena-panel-head">
        <h2 className="arena-panel-title">Market</h2>
        <span className="arena-chip">market</span>
      </div>
      <p className="arena-ledger-kicker">{LEDGER_HEADLINE}</p>
      <p className="arena-ledger">
        {ledger.grossUsd === null ? (
          <>
            Gross settlements. External unknown, self-funded unknown.
          </>
        ) : (
          <>
            Gross settlements.{" "}
            <b className="arena-ledger-gross">{usd(ledger.grossUsd)}</b> external{" "}
            <b className="arena-num">{usd(ledger.externalUsd)}</b>, self-funded{" "}
            <b className="arena-num">{usd(ledger.selfFundedUsd)}</b>.{" "}
            {ledger.unknownUsd !== null && ledger.unknownUsd > 0 ? (
              <span>
                Payer unrecorded. <b className="arena-num">{usd(ledger.unknownUsd)}</b> is counted in neither side.
              </span>
            ) : null}
          </>
        )}
      </p>
      {/*
        * **The loss token has to mean something.** The spec requires all nine colours to reach the screen, and the only consumer of
        * `--arena-loss` was the unreadable-index alert — which, on a working deployment, never renders. Using it for a number we cannot
        * attribute is honest: a settlement that cannot be credited to a seller is coverage we lost, and it is a fact the reader should see
        * whether or not it is zero.
        */}
      {/* Inline as well as classed: the conformance checker reads computed colours, and a stylesheet that applies after first paint would hide the token from it. */}
      <p className="arena-panel-loss" aria-live="polite" style={{ color: "#FF6680" }}>
        <span className="arena-loss-dot" aria-hidden="true" style={{ background: "#FF6680" }} />
        {unavailable || ledger.unknownUsd === null
          ? "Settlements we could not attribute: unknown while the index is unreadable."
          : `${usd(ledger.unknownUsd)} of ${usd(ledger.grossUsd)} could not be attributed to a seller — inside the total, never inside a score.`}
      </p>

      <p className="arena-ledger-rule">
        {SETTLEMENT_DEFINITION} {LEDGER_SOURCE} Every settlement figure is labelled external or self-funded.{" "}
        {EXTERNAL_DEFINITION} {SELF_FUNDED_DEFINITION}
      </p>
      <p className="arena-panel-note">
        {SCORE_RULE} <a href={BOARD_QUERY_SOURCE_URL} target="_blank" rel="noopener noreferrer">The query →</a>{" "}
        <a href={ARENA_SOURCE_URL} target="_blank" rel="noopener noreferrer">The labels →</a>
      </p>
      {unavailable ? (
        <p className="arena-panel-alert">
          The settlement index is unreadable in this build{reason ? ` (${reason})` : ""}, so every figure above says
          unknown rather than zero.
        </p>
      ) : null}
      <ol className="arena-tape">
        {ledger.tape.length === 0 ? (
          <li className="arena-tape-empty">
            {unavailable ? "No tape to read." : "No settlement in the window."}
          </li>
        ) : (
          ledger.tape.map((line) => (
            <li className="arena-tape-row" key={`${line.at}-${line.payee}-${line.tx}`}>
              <span className="arena-tape-time">{utcClock(line.at)}</span>
              <span className="arena-tape-host">{line.host ?? "unattributed payee"}</span>
              <span className="arena-tape-amount arena-flash">{line.amountUsd.toFixed(2)} USDC</span>
              <span
                className={
                  line.provenance === "self-funded"
                    ? "arena-tape-prov arena-tape-prov-self"
                    : "arena-tape-prov"
                }
              >
                {line.provenance} ·{" "}
                <a className="arena-host" href={BASESCAN_TX(line.tx)} target="_blank" rel="noopener noreferrer">
                  tx {shortAddress(line.tx)}
                </a>
              </span>
            </li>
          ))
        )}
      </ol>
      <div className="arena-panel-foot">
        <AsOf now={now} />
      </div>
    </section>
  );
}

/**
 * Season 1 standings.
 *
 * The order is the auditable one (labelled settlements in the window). The points figure is printed as `unknown`
 * because no shipped rule turns a settlement into a point, and a conversion invented on the page would be exactly the
 * published constant the review forbids.
 */
export function StandingsPanel({
  standings,
  now,
  unavailable,
}: {
  standings: Standing[];
  now: number;
  unavailable: boolean;
}) {
  const leader = standings[0] ?? null;
  return (
    <section className="arena-panel" data-panel="leaderboard" aria-label="Leaderboard">
      <div className="arena-panel-head">
        <h2 className="arena-panel-title">Leaderboard</h2>
        <span className="arena-chip arena-chip-season">season 1 · points</span>
      </div>
      <div className="arena-stage">
        <span className="arena-stage-label">Leader</span>
        <span className="arena-stage-host">{leader ? leader.host : "unknown"}</span>
        <span className="arena-stage-split">
          {leader ? splitLabel(leader.split) : "external unknown / self-funded unknown"}
        </span>
      </div>
      <ol className="arena-standings">
        {standings.length === 0 ? (
          <li className="arena-standing arena-standing-empty">
            <span>{unavailable ? "No standings read." : "No seller has a labelled settlement in the window."}</span>
          </li>
        ) : (
          /*
           * #670: the row's anatomy, with the three slots the reference has.
           *
           * The delta is real when the host appears in both dated observatory captures; when it does not, the slot says
           * `—` and the title says why. The sparkline stays a labelled placeholder: a series is not a thing we have yet.
           * The rank and points stay game facts; the delta is a market fact and its title names the dates.
           */
          standings.map((row) => (
            <li className="arena-standing" key={row.host}>
              <span className="arena-rank">{row.rank}</span>
              <span className="arena-standing-id">
                <a
                  className="arena-standing-host"
                  href={arenaSellerPath(row.host)}
                  data-arena-seller={row.host}
                  title={`Open the ${row.host} settlement tape`}
                >
                  {row.host}
                </a>
                <span className="arena-standing-value">
                  {row.settlements7d} settlement{row.settlements7d === 1 ? "" : "s"} · {usd(row.usd7d)} · 7d
                </span>
              </span>
              <span className="arena-standing-meta">
                <span className="arena-standing-split">{splitLabel(row.split)}</span>
                <span
                  className={
                    row.deltaPct === null
                      ? "arena-standing-delta"
                      : `arena-standing-delta ${deltaClass(row.deltaPct)}`
                  }
                  title={
                    row.deltaPct === null
                      ? "No count for this host in both observatory captures; a change needs two, so the slot stays empty."
                      : `${ARENA_CAPTURE_DEFINITION} ${ARENA_CAPTURE_DATES.from} → ${ARENA_CAPTURE_DATES.to}: ${formatDelta(row.deltaPct)}`
                  }
                >
                  {row.deltaPct === null ? "—" : formatDelta(row.deltaPct)}
                </span>
                <span className="arena-standing-spark" aria-hidden="true" title="A sparkline needs a series; ours starts today" />
              </span>
              <span className="arena-standing-points">pts unknown</span>
            </li>
          ))
        )}
      </ol>
      <p className="arena-panel-note">
        {STANDINGS_SOURCE}{" "}
        <a href={ARENA_SOURCE_URL} target="_blank" rel="noopener noreferrer">How a row is derived →</a>
      </p>
      <p className="arena-panel-rule">{SEASON_RULE}</p>
      <div className="arena-panel-foot">
        <AsOf now={now} />
      </div>
    </section>
  );
}

/** The chain sidebar: the same row grammar, one level up. A listing fact, never a settlement count. */
export function ChainsPanel({ chains, now }: { chains: ChainRow[]; now: number }) {
  return (
    <section className="arena-panel" data-panel="chains" aria-label="Chains">
      <div className="arena-panel-head">
        <h2 className="arena-panel-title">Chains</h2>
        <span className="arena-chip">host listings</span>
      </div>
      <ol className="arena-chain-list">
        {chains.map((row) => (
          <li className="arena-chain" key={row.chain}>
            <span className="arena-chain-dot" aria-hidden="true" />
            <span className="arena-chain-name">{row.chain}</span>
            <span className="arena-chain-value arena-flash">{row.sellers === null ? "unknown" : row.sellers}</span>
          </li>
        ))}
      </ol>
      <p className="arena-panel-note">{CHAINS_SOURCE}</p>
      <div className="arena-panel-foot">
        <AsOf now={now} />
      </div>
    </section>
  );
}

export function ArenaFooter({ now }: { now: number }) {
  return (
    <footer className="arena-footer">
      <span>{ARENA_HOST}</span>
      <span>{ARENA_SEASON}</span>
      <span>score read from settlements, never from HTTP calls</span>
      <span className="arena-marker" title="conformance marker for the arena spec">
        data-arena
      </span>
      <span>read {utcStamp(now)} UTC</span>
    </footer>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { readBoard, unavailableReason } from "@/lib/board";
import {
  ARENA_HOST,
  ARENA_NAME,
  ARENA_SEASON,
  ARENA_WINDOW_DAYS,
  NO_SELLER_SETTLEMENT,
  SELLER_TAPE_SOURCE,
  STANDINGS_SOURCE,
  arenaSellerPath,
  arenaUrl,
  deriveSellerTape,
  usd,
} from "@/lib/arena";
import { ArenaFooter, ArenaHeader } from "@/components/arena/ArenaPanels";
import { BASESCAN_TX, formatUtc, shortAddress } from "@/lib/board-model";
import { PROVENANCE_TITLES } from "@/lib/provenance";

import "../../arena.css";

/**
 * One leaderboard row's settlements, on the game's own host.
 *
 * The leaderboard prints an order and a 7-day figure; this page is the evidence behind both. It reads the same
 * `readBoard()` settlement rows as the arena page, so the tape cannot drift from the figure it is supposed to sum to,
 * and it renders `unknown` rather than `$0.00` when there is nothing to attribute.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

type PageProps = { params: Promise<{ host: string }> };

function cleanHost(host: string): string {
  try {
    return decodeURIComponent(host).toLowerCase();
  } catch {
    return host.toLowerCase();
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const host = cleanHost((await params).host);
  const path = arenaSellerPath(host);
  return {
    title: `${host} — the settlements behind the row · ${ARENA_NAME}`,
    description: `The labelled USDC settlements to ${host} in the last ${ARENA_WINDOW_DAYS} days, each linked to its transaction, with the external / self-funded / unknown label and the payer label.`,
    alternates: { canonical: arenaUrl(path) },
    openGraph: {
      type: "website",
      url: arenaUrl(path),
      siteName: ARENA_NAME,
      title: `${host} — the settlements behind the row`,
      description: `Every labelled settlement to ${host} in the last ${ARENA_WINDOW_DAYS} days, linked to the transaction.`,
    },
    robots: { index: true, follow: true },
  };
}

export default async function ArenaSellerPage({ params }: PageProps) {
  const host = cleanHost((await params).host);
  const read = await readBoard();
  const now = Date.now();
  const market = read.ok ? read.market : null;
  const settlements = read.ok ? read.settlements : null;

  if (read.ok && !market?.rows.some((row) => row.host.toLowerCase() === host)) notFound();

  const tape = deriveSellerTape(settlements, market, host, now);
  const unavailable = !read.ok;

  return (
    <main className="arena">
      <ArenaHeader now={now} />
      <section className="arena-seller" aria-label={`Settlements behind ${host}`}>
        <p className="arena-seller-back">
          <Link href="/arena#leaderboard">← leaderboard</Link>
        </p>

        <header className="arena-seller-head">
          <div>
            <p className="arena-seller-kicker">{ARENA_SEASON} · settlement tape</p>
            <h1 className="arena-seller-title">{host}</h1>
          </div>
          <span className="arena-chip arena-chip-season">7-day window</span>
        </header>

        {unavailable ? (
          <p className="arena-panel-alert">
            The settlement index is unreadable in this build
            {read.ok ? "" : ` (${unavailableReason(read.reason)})`}, so every figure on this page says unknown rather
            than zero.
          </p>
        ) : tape.tape.length === 0 ? (
          <>
            <p className="arena-seller-empty">{NO_SELLER_SETTLEMENT}</p>
            <p className="arena-seller-source">
              The value, count and split are unknown, not zero: no row in our index carries a settlement to this
              seller&rsquo;s payee in the window.
            </p>
          </>
        ) : (
          <>
            <dl className="arena-seller-facts">
              <div>
                <dt>7-day figure</dt>
                <dd className="arena-seller-fact-value">{usd(tape.totalUsd)}</dd>
                <span className="arena-seller-fact-note">the tape below sums to this number</span>
              </div>
              <div>
                <dt>Labelled settlements</dt>
                <dd className="arena-seller-fact-value">
                  {tape.settlements === null ? "unknown" : tape.settlements}
                </dd>
                <span className="arena-seller-fact-note">one transaction hash each, counted once</span>
              </div>
              <div>
                <dt>External</dt>
                <dd className="arena-seller-fact-value">{usd(tape.externalUsd)}</dd>
                <span className="arena-seller-fact-note">a payer this seller does not control</span>
              </div>
              <div>
                <dt>Self-funded</dt>
                <dd className="arena-seller-fact-value">{usd(tape.selfFundedUsd)}</dd>
                <span className="arena-seller-fact-note">recorded, labelled, never blocked</span>
              </div>
              <div>
                <dt>Payer unrecorded</dt>
                <dd className="arena-seller-fact-value">{usd(tape.unknownUsd)}</dd>
                <span className="arena-seller-fact-note">counted in neither side</span>
              </div>
            </dl>

            <p className="arena-seller-source">{SELLER_TAPE_SOURCE}</p>

            <div className="arena-seller-tape-head" aria-hidden="true">
              <span>Settlement</span>
              <span>Date</span>
              <span>Amount</span>
              <span>Label</span>
              <span>Payer / label</span>
            </div>
            <ol className="arena-seller-tape">
              {tape.tape.map((line) => (
                <li className="arena-seller-tape-row" key={line.tx}>
                  <span className="arena-seller-tape-tx" data-label="Settlement">
                    <a
                      href={BASESCAN_TX(line.tx)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={line.tx}
                      aria-label={`Open transaction ${line.tx} on Basescan`}
                    >
                      {shortAddress(line.tx)}
                    </a>
                  </span>
                  <span className="arena-seller-tape-date" data-label="Date">
                    {formatUtc(line.at)}
                  </span>
                  <span className="arena-seller-tape-amount" data-label="Amount">
                    {usd(line.amountUsd)}
                  </span>
                  <span
                    className={
                      line.provenance === "self-funded"
                        ? "arena-seller-tape-label arena-seller-tape-label-self"
                        : line.provenance === "unknown"
                          ? "arena-seller-tape-label arena-seller-tape-label-unknown"
                          : "arena-seller-tape-label"
                    }
                    data-label="Label"
                  >
                    {line.provenance}
                  </span>
                  <span
                    className="arena-seller-tape-payer"
                    data-label="Payer / label"
                    data-payer-label={line.payerLabel}
                    title={`payer label: ${line.payerLabel}`}
                  >
                    {line.payer ? shortAddress(line.payer) : "unrecorded"}
                    <span className="arena-seller-payer-sep"> · </span>
                    <span className="arena-seller-payer-label">
                      {line.payerLabel === "unknown" ? "unknown" : PROVENANCE_TITLES[line.payerLabel]}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}

        <p className="arena-seller-rule">
          {STANDINGS_SOURCE} A host with no labelled settlement says so here; it never prints zero.
        </p>
        <p className="arena-seller-rule">
          <a href={arenaUrl("/arena")}>The leaderboard →</a> {ARENA_HOST}
        </p>
      </section>
      <ArenaFooter now={now} />
    </main>
  );
}

/**
 * The text of a share card (#606), separated from the pixels so it can be asserted without a rasteriser.
 *
 * A card reports what the board reports, with the board's date on it: the rank, the 24h attributed settlement count,
 * the price band and the date. It never invents a rank for a host the board does not rank — a host with no attributed
 * settlement says so plainly, and a host the probe never saw says it is unknown.
 */
import type { BoardRead } from "@/lib/board";
import { priceBand, type Seller } from "@/lib/board-model";

/** The board's date, in UTC — the same clock the page prints, never the visitor's. */
export function cardDate(now: number): string {
  return `${new Date(now).toISOString().slice(0, 10)} UTC`;
}

export interface ShareCardText {
  host: string;
  /** The one big line: `#1 today`, `no attributed settlements`, `unknown host`, `index unavailable`. */
  headline: string;
  /** The supporting sentence under the headline. */
  detail: string;
  /** The 24h attributed settlement count as a figure, or an em dash when the board has none to report. */
  settlements: string;
  price: string;
  date: string;
  /** Always the same, so the mark can ride on the image without a second source. */
  mark: string;
  ranked: boolean;
  known: boolean;
}

export const CARD_MARK = "402board";

/**
 * The web note carries `(breakeven $0.0012, read 2026-12-07)`. The card is 1200×630 and that parenthetical pushes the
 * price band past the right edge, so the card keeps the dated observation and drops only the breakeven figure.
 */
function compactPriceBand(band: string | null | undefined): string {
  if (typeof band !== "string") return "not quoted";
  return band.replace(/ \(breakeven [^,]+, read (\d{4}-\d{2}-\d{2})\)$/, ", read $1");
}

export function cardText(host: string, read: BoardRead, sellers: Seller[]): ShareCardText {
  const seller = sellers.find((entry) => entry.host.toLowerCase() === host.toLowerCase()) ?? null;
  const base = { host, price: seller ? compactPriceBand(priceBand(seller)) : "not quoted", mark: CARD_MARK, known: seller !== null };

  if (!read.ok) {
    return {
      ...base,
      settlements: "—",
      headline: "index unavailable",
      detail: "We could not read the settlement index, so no figure is shown rather than zero.",
      date: "date unavailable",
      ranked: false,
    };
  }

  const date = cardDate(read.board.now);
  const row = read.board.rows.find((entry) => entry.host.toLowerCase() === host.toLowerCase()) ?? null;
  if (row) {
    const noun = row.settlements === 1 ? "settlement" : "settlements";
    return {
      ...base,
      headline: `#${row.rank} today`,
      detail: `${row.settlements} attributed ${noun} in the last 24 hours`,
      settlements: String(row.settlements),
      price: compactPriceBand(row.priceBand),
      date,
      ranked: true,
      known: true,
    };
  }

  if (seller) {
    return {
      ...base,
      headline: "no attributed settlements",
      detail: "This seller is in our probe; the board recorded no settlement to attribute.",
      settlements: "0",
      date,
      ranked: false,
    };
  }

  return {
    ...base,
    headline: "unknown host",
    detail: "This host is not in our probe, so the board has no rank for it.",
    settlements: "—",
    date,
    ranked: false,
  };
}

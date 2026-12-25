/**
 * #1133 / R334 — the two payee leaderboards, revenue and volume, published separately.
 *
 * R334 measured that the two orderings disagree enough that one leaderboard hides the other's leader:
 * the largest revenue payee sits far down the volume order, while the largest volume payee is still
 * visible near the top of the revenue order. A single table therefore shows one business and calls it
 * the market.
 *
 * Three rules decide every number here:
 *
 *  - **Two rankings, never one blended score.** Revenue and volume are each other's context, not two
 *    halves of a composite; the pair is printed side by side and never combined.
 *  - **The unit travels with the share.** A share is printed as "61.63% of volume (transfers)" or
 *    "65.98% of revenue (USD)". `shareWithUnit` refuses an empty unit, so a share cannot be
 *    rendered bare.
 *  - **No figure is retyped.** Both orderings, both top-1/top-10 shares and both cross-ranks are derived
 *    from the committed payee market (`market-payees.generated.json`), whose own rows re-derive from the
 *    #803 sweep and the dated volume capture.
 */
import { PAYEE_MARKET, formatCount, formatShare, shortAddress } from "@/lib/market-payees";

export type LeaderboardDimension = "revenue" | "volume";

export interface PayeeLeaderboardRow {
  rank: number;
  address: string;
  hosts: number;
  value: number;
  share: number;
}

export interface OtherLeader {
  dimension: LeaderboardDimension;
  address: string;
  rank: number;
  value: number;
}

export interface PayeeLeaderboard {
  dimension: LeaderboardDimension;
  /** The heading, with its unit named in the heading itself. */
  heading: string;
  /** The unit phrase that follows every share of this ranking. */
  shareUnit: string;
  /** The value column label, with its unit. */
  valueColumn: string;
  /** The measure and window, stated in one sentence. */
  measure: string;
  captureDate: string;
  rows: PayeeLeaderboardRow[];
  top1Share: number;
  top10Share: number;
  total: number;
  leader: PayeeLeaderboardRow;
  /** The other ranking's leader and where that leader ranks in this ranking. */
  otherLeader: OtherLeader;
}

/** The date every row is drawn from. Never "today". */
export const LEADERBOARD_CAPTURE_DATE = PAYEE_MARKET.sources.volume.captureAt ?? "an unstated date";
export const LEADERBOARD_SWEEP_DATE = PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "an unstated date";

/**
 * Format a share with its unit. A share without a unit is not a publishable number, so this throws
 * rather than returning a bare percentage — the guard the row asks for.
 */
export function shareWithUnit(share: number, unit: string): string {
  const label = typeof unit === "string" ? unit.trim() : "";
  if (label === "") {
    throw new Error("market-payee-leaderboards: a share cannot be rendered without its unit");
  }
  return `${formatShare(share)} of ${label}`;
}

const UNIT = {
  revenue: "revenue (USD)",
  volume: "volume (transfers)",
} as const;

function rankPayees(): { revenueOrder: PayeeLeaderboardRow[]; volumeOrder: PayeeLeaderboardRow[] } {
  const payees = PAYEE_MARKET.payees;
  const revenueTotal = PAYEE_MARKET.totals.incomeUsd;
  const volumeTotal = PAYEE_MARKET.totals.transfers7d;
  if (!(revenueTotal > 0)) throw new Error("market-payee-leaderboards: revenue total is not positive, so no revenue share can be stated");
  if (!(volumeTotal > 0)) throw new Error("market-payee-leaderboards: volume total is not positive, so no volume share can be stated");

  const revenueOrder = [...payees]
    .sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address))
    .map((row, index) => ({
      rank: index + 1,
      address: row.address,
      hosts: row.hosts,
      value: row.incomeUsd,
      share: row.incomeUsd / revenueTotal,
    }));

  const volumeOrder = [...payees]
    .sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address))
    .map((row, index) => ({
      rank: index + 1,
      address: row.address,
      hosts: row.hosts,
      value: row.transfers7d,
      share: row.transfers7d / volumeTotal,
    }));

  return { revenueOrder, volumeOrder };
}

const ORDER = rankPayees();

function board(
  dimension: LeaderboardDimension,
  order: PayeeLeaderboardRow[],
  otherOrder: PayeeLeaderboardRow[],
  otherDimension: LeaderboardDimension,
): PayeeLeaderboard {
  const total = dimension === "revenue" ? PAYEE_MARKET.totals.incomeUsd : PAYEE_MARKET.totals.transfers7d;
  const rows = order.slice(0, 10);
  const top1Share = order[0] ? order[0].value / total : 0;
  const top10Share = rows.reduce((sum, row) => sum + row.value, 0) / total;
  const otherLeaderRow = otherOrder[0];
  if (!otherLeaderRow) throw new Error(`market-payee-leaderboards: ${otherDimension} has no leader`);
  const otherRankHere = order.findIndex((row) => row.address === otherLeaderRow.address) + 1;
  if (otherRankHere < 1) {
    throw new Error(`market-payee-leaderboards: the ${otherDimension} leader is not ranked in the ${dimension} order`);
  }

  return {
    dimension,
    heading:
      dimension === "revenue"
        ? "Ranked by revenue — income in USD (7-day)"
        : "Ranked by volume — USDC transfers (7-day)",
    shareUnit: UNIT[dimension],
    valueColumn: dimension === "revenue" ? "Revenue (USD)" : "Volume (transfers)",
    measure:
      dimension === "revenue"
        ? "Revenue is the observatory's reported 7-day income in USD (a relative index, not settled value), counted once per payee."
        : "Volume is the observatory's 7-day USDC transfer count, counted once per payee; it is transfers, not HTTP calls.",
    captureDate: LEADERBOARD_CAPTURE_DATE,
    rows,
    top1Share,
    top10Share,
    total,
    leader: order[0],
    otherLeader: {
      dimension: otherDimension,
      address: otherLeaderRow.address,
      rank: otherRankHere,
      value: otherLeaderRow.value,
    },
  };
}

/** Payees ranked by revenue (7-day income in USD), with the volume leader's rank among them. */
export function revenueLeaderboard(): PayeeLeaderboard {
  return board("revenue", ORDER.revenueOrder, ORDER.volumeOrder, "volume");
}

/** Payees ranked by volume (7-day USDC transfers), with the revenue leader's rank among them. */
export function volumeLeaderboard(): PayeeLeaderboard {
  return board("volume", ORDER.volumeOrder, ORDER.revenueOrder, "revenue");
}

/** The mapped-subset caveat R334 requires on the page, derived from the committed join counts. */
export function leaderboardCaveat(): string {
  const { join, sources } = PAYEE_MARKET;
  const captureRows = sources.volume.captureRows ?? join.hostsWithVolume;
  const unmappedInCapture = Math.max(0, captureRows - join.hostsWithVolume);
  return (
    `The join covers hosts with a payTo in the ${LEADERBOARD_SWEEP_DATE} sweep: ${formatCount(join.joinedHosts)} of ` +
    `${formatCount(join.sweptHosts)} swept hosts joined the ${LEADERBOARD_CAPTURE_DATE} volume capture ` +
    `(${formatCount(join.noAddressHosts)} swept hosts publish no address, and ${formatCount(unmappedInCapture)} hosts in the ` +
    `capture are not in the sweep). These are shares within the mapped subset, not of the whole market, and they are ` +
    `never combined into a blended score.`
  );
}

/** The cross-leader sentence for one ranking: the other leader by name and its rank here. */
export function otherLeaderSentence(leaderboard: PayeeLeaderboard): string {
  const other = leaderboard.otherLeader;
  const otherLabel = other.dimension === "volume" ? "volume" : "revenue";
  const unit = leaderboard.dimension === "revenue" ? "revenue (USD)" : "volume (transfers)";
  return (
    `The ${otherLabel} leader ${shortAddress(other.address)} ranks #${formatCount(other.rank)} by ${unit} ` +
    `(the ranking's rank among all ${formatCount(PAYEE_MARKET.totals.payees)} payees).`
  );
}

/**
 * Assert that every percentage in rendered text carries its unit immediately after it. Exported so the
 * test can prove both directions: the rendered leaderboards pass, and a share rendered without its unit throws.
 */
export function assertSharesCarryUnits(markup: string, units: readonly string[] = [UNIT.revenue, UNIT.volume]): void {
  const text = markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  for (const match of text.matchAll(/\d+(?:\.\d+)?%/g)) {
    const after = text.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 80);
    if (!units.some((unit) => after.includes(` of ${unit}`))) {
      throw new Error(`market-payee-leaderboards: a share was rendered without its unit: "${match[0]}${after.slice(0, 40)}"`);
    }
  }
}

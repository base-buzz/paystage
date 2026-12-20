/**
 * The published payee-level market (#809 / R146).
 *
 * Every figure on `/market/payees` is read from `market-payees.generated.json`, which
 * `scripts/gen-market-payees.mjs` derives from two committed inputs: the #803 payee sweep (seller
 * identity) and the dated observatory volume capture (transfers and income). There is no network read
 * here and no second measurement: the page says where the numbers came from, and the guard re-derives
 * them from the same rows.
 *
 * The sentences below are the only path from the artefact to the page. In particular:
 *
 *   - the **zero address** is named as `no address` and its income is printed in an excluded block,
 *     never folded into a payee total and never ranked as a top earner;
 *   - the **top-two share** and the **largest payee's share** are printed as separate facts, because
 *     one dominant address is the market's shape and a top-two percentage can hide it;
 *   - the page states the **host count per payee**, so a 2-hostname seller and a 124-hostname seller
 *     are not confused with 126 sellers;
 *   - **every earnings figure is the payee's own total** (#813 / R148). `income7dUsd` is the seller's
 *     7-day income repeated on each of its hosts, not a per-host figure, so the page says so wherever an
 *     income number appears and never lets a reader add the hosts together.
 */
import generated from "@/lib/market-payees.generated.json";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

/** One row of the published income ranking (#813). */
export interface PayeeIncomeRankRow {
  rank: number;
  address: string;
  hosts: number;
  transfers7d: number;
  incomeUsd: number;
  shareOfIncome: number;
  /** Where the payee's highest-income host sat in a host-level income ordering. */
  hostOrderRank: number;
  /** `hostOrderRank − rank`; a positive number is how many repeated host entries it moved past. */
  rankChange: number;
}

export interface PayeeIncomeRanking {
  rule: string;
  top: PayeeIncomeRankRow[];
}

export interface PayeeMarketRow {
  address: string;
  hosts: number;
  transfers7d: number;
  incomeUsd: number;
}

export interface PayeeMarketFigure {
  address: string;
  hosts: number;
  transfers7d: number;
  incomeUsd: number;
  share: number;
}

/** One row of a payee leaderboard (#1133). The unit is the board's, and the share is of that board's total. */
export interface PayeeLeaderboardRow {
  rank: number;
  address: string;
  hosts: number;
  transfers7d: number;
  incomeUsd: number;
  share: number;
}

export interface PayeeLeaderboardBoard {
  label: "revenue" | "volume";
  /** The unit every figure on this board is measured in: USD income or USDC transferred. */
  unit: string;
  top: PayeeLeaderboardRow[];
  top1Share: number;
  top10Share: number;
  total: number;
  leader: { address: string; value: number; rank: number };
  /** The other board's leader, named with that board's unit and the rank it holds on this board. */
  otherLeader: { ranking: "revenue" | "volume"; unit: string; address: string; value: number; rank: number };
}

export interface PayeeMarketRecord {
  schema: string;
  sources: {
    payeeSweep: {
      file: string;
      schema: string | null;
      sweepDate: string | null;
      hostsSwept: number | null;
      distinctPayeesAdvertised: number | null;
      sha256?: string;
    };
    volume: {
      file: string;
      schema: string | null;
      captureAt: string | null;
      captureFile: string | null;
      captureRows: number | null;
      sha256?: string;
    };
  };
  method: string;
  join: {
    sweptHosts: number;
    hostsWithVolume: number;
    joinedHosts: number;
    noAddressHosts: number;
    multiPayeeHosts: number;
    closed: boolean;
    rawTransfers: number;
    rawIncomeUsd: number;
  };
  totals: {
    payees: number;
    hosts: number;
    transfers7d: number;
    incomeUsd: number;
    hostsPerPayee: number | null;
  };
  concentration: {
    largest: PayeeMarketFigure | null;
    second: PayeeMarketFigure | null;
    topTwo: { addresses: string[]; transfers7d: number; share: number } | null;
  };
  noAddress: {
    hostsWithVolume: number;
    transfers7d: number;
    incomeUsd: number;
    causes: Record<string, number>;
    zeroAddress: {
      address: string;
      hosts: number;
      hostnames: { host: string; transfers7d: number; incomeUsd: number }[];
      transfers7d: number;
      incomeUsd: number;
    };
  };
  payees: PayeeMarketRow[];
  incomeRanking: PayeeIncomeRanking;
  leaderboards: {
    revenue: PayeeLeaderboardBoard;
    volume: PayeeLeaderboardBoard;
  };
}

export const PAYEE_MARKET = generated as unknown as PayeeMarketRecord;

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export function formatCount(value: number): string {
  return count.format(value);
}

export function formatUsd(value: number): string {
  return usd.format(value);
}

export function formatShare(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

/** Short address for a table cell; the full address stays in the title and the artefact. */
export function shortAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}…${address.slice(-4)}`;
}

/**
 * A share is never printed bare (#1133). Revenue is USD income and volume is USDC transferred; a reader
 * who sees `96.8%` without the unit will read it as the other measure. This is the only spelling of a
 * share on the payee leaderboards, and it refuses an empty unit rather than render one.
 */
export function shareWithUnit(share: number, unit: string): string {
  const trimmed = unit.trim();
  if (trimmed === "") throw new Error("market-payees: a share must be rendered with its unit");
  return `${formatShare(share)} of ${trimmed}`;
}

/** The top-1 and top-10 shares of one board, each attached to its own unit. */
export function leaderboardShareSentence(board: PayeeLeaderboardBoard): string {
  return (
    `Top 1 payee holds ${shareWithUnit(board.top1Share, board.unit)}; ` +
    `the top ten hold ${shareWithUnit(board.top10Share, board.unit)}.`
  );
}

/** Where the other board's leader sits on this board — the cross-reference the row asks for. */
export function leaderboardCrossReferenceSentence(board: PayeeLeaderboardBoard): string {
  const other = board.otherLeader;
  return (
    `The largest payee by ${other.ranking} (${other.unit}) — ${shortAddress(other.address)} — ` +
    `ranks #${formatCount(other.rank)} by ${board.label} (${board.unit}).`
  );
}

/** The board's population, window and dates. A share without its population is a claim with no denominator. */
export function leaderboardCaption(board: PayeeLeaderboardBoard, record: PayeeMarketRecord = PAYEE_MARKET): string {
  const sweep = record.sources.payeeSweep.sweepDate ?? "an unstated sweep date";
  const capture = record.sources.volume.captureAt ?? "an unstated capture date";
  return (
    `Population: ${formatCount(record.totals.payees)} payees with measured volume on ` +
    `${formatCount(record.join.joinedHosts)} joined hosts, from the ${sweep} payee sweep and the ${capture} volume ` +
    `capture, in the 7-day window. Ranked by each payee's own ${board.unit}; a row is a payee, not a host listing.`
  );
}

/**
 * The mapped-subset caveat (#1133): the join covers only hosts with a `payTo` in the sweep. The unmapped
 * count is the snapshot host rows the join did not reach, computed from the artefact rather than typed.
 */
export function mappedSubsetCaveat(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const sweep = record.sources.payeeSweep.sweepDate ?? "an unstated sweep date";
  const snapshotHosts = record.sources.volume.captureRows ?? record.join.joinedHosts + record.join.noAddressHosts;
  const unmapped = Math.max(0, snapshotHosts - record.join.joinedHosts);
  return (
    `The join covers only hosts with a payTo in the ${sweep} sweep: ${formatCount(unmapped)} of the ` +
    `${formatCount(snapshotHosts)} snapshot hosts are unmapped, so these are shares within the mapped subset, not the whole market.`
  );
}

/**
 * The sentence that stops a reader adding a payee's hosts together (#813 / R148).
 *
 * `hosts` is the payee's own host count, which the table prints in the next cell. The wording is the
 * row's: *income is the payee's total, repeated on each of its N hosts — it is not N times that figure*.
 */
export function incomeRepeatSentence(hosts: number): string {
  const noun = hosts === 1 ? "host" : "hosts";
  return `income is the payee's total, repeated on each of its ${hosts} ${noun} — it is not ${hosts} times that figure`;
}

/**
 * The same warning where the host count varies down a column. It names summing as the wrong move,
 * because that is the mistake a reader makes when the same figure appears on several hosts.
 */
export const INCOME_REPEAT_WARNING =
  "Income is the payee's total, repeated on each of its hosts — it is not one figure per host and it is not the figure times the host count. Summing a payee's hosts would count the same income again, so no total here adds a payee's hosts together.";

/** The seller count and the sample it was measured on. A count without its denominator is a claim. */
export function payeeTotalSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const { totals, join, sources } = record;
  return (
    `${formatCount(totals.payees)} distinct payees carry measured volume on ${formatCount(join.joinedHosts)} of the ` +
    `${formatCount(join.sweptHosts)} hosts swept from the unpaid challenge on ${sources.payeeSweep.sweepDate ?? "an unstated date"}. ` +
    `${formatCount(totals.hostsPerPayee ?? 0)} hosts per payee on average: the market is counted per seller, not per listing. ` +
    `The sweep itself found ${formatCount(sources.payeeSweep.distinctPayeesAdvertised ?? 0)} distinct advertised payees; ` +
    `${formatCount(totals.payees)} of them are a host's primary payTo with a volume row, and the rest are secondary accepts ` +
    `whose host's volume is attributed once to the primary address.`
  );
}

/**
 * The concentration, said out loud. The top-two line is not enough on its own, so the page prints the
 * largest payee's share on its own line as well.
 */
export function topTwoSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const topTwo = record.concentration.topTwo;
  if (topTwo === null) return "No two payees could be compared, so no top-two concentration is stated.";
  const [first, second] = record.concentration.topTwo?.addresses ?? [];
  const firstRow = record.concentration.largest;
  const secondRow = record.concentration.second;
  return (
    `The top two payees hold ${formatShare(topTwo.share)} of all measured transfers — ` +
    `${formatCount(firstRow?.hosts ?? 0)} hostname${(firstRow?.hosts ?? 0) === 1 ? "" : "s"} at ${shortAddress(first)} and ` +
    `${formatCount(secondRow?.hosts ?? 0)} at ${shortAddress(second)}. ` +
    `A market where two addresses hold ${formatShare(topTwo.share)} is not a market of many sellers.`
  );
}

/** The largest payee's own line — the figure a top-two percentage can hide. */
export function largestPayeeSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const largest = record.concentration.largest;
  if (largest === null) return "No payee was measured, so no largest payee is stated.";
  return (
    `The largest payee alone — ${largest.address} — holds ${formatShare(largest.share)} of measured transfers on ` +
    `${formatCount(largest.hosts)} hostname${largest.hosts === 1 ? "" : "s"}, and ${formatUsd(largest.incomeUsd)} of measured income.`
  );
}

/**
 * The zero address, printed beside the totals rather than inside them. R146 found it carrying 100% of
 * the sample's income; that income is unattributed, and the sentence says so instead of ranking it.
 */
export function zeroAddressSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const zero = record.noAddress.zeroAddress;
  if (zero.hosts === 0) {
    return "No swept host published the zero address, so no income had to be removed as no-address.";
  }
  const names = zero.hostnames.map((row) => row.host).join(", ");
  return (
    `${formatCount(zero.hosts)} host${zero.hosts === 1 ? "" : "s"} published only the zero address (${names}): ` +
    `${formatUsd(zero.incomeUsd)} of income and ${formatCount(zero.transfers7d)} transfers. ` +
    `That is no address, not a seller, so it is in no payee total and no top-earner line — the zero address cannot appear as a payee.`
  );
}

/** The no-address block's remainder, so a reader can see what else left the totals. */
export function noAddressSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const { noAddress, join } = record;
  const others = noAddress.hostsWithVolume - noAddress.zeroAddress.hosts;
  return (
    `Beyond the zero address, ${formatCount(others)} hosts with volume carried no primary address; the whole no-address block is ` +
    `${formatCount(noAddress.hostsWithVolume)} of the ${formatCount(join.hostsWithVolume)} swept hosts with volume, ` +
    `${formatUsd(noAddress.incomeUsd)} of income in total, and every dollar of it is excluded from the payee total.`
  );
}

/** The market's own totals, after the no-address block has left them. */
export function marketTotalsSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  return (
    `The market is a reported ${formatCount(record.totals.transfers7d)} de-duplicated transfers and ` +
    `${formatUsd(record.totals.incomeUsd)} of income across ${formatCount(record.totals.payees)} payees — ${TRANSFERS_INDEX_LABEL}, ` +
    `not settled value: an on-chain sample of the top payees runs about 5.8× lower than the field implies (R169). ` +
    `Income is the payee's total, repeated on each of its hosts — it is not one figure per host, and it is never ` +
    `multiplied by the host count (R148). Identical (transfers7d, income7dUsd, payers7d) observations on one payee's ` +
    `hostnames are one observation (R143), not extra volume; the host count still records every hostname.`
  );
}

/**
 * The income ranking, re-ranked per payee (#813). The finding is the rank change: a host-level income
 * list repeats a seller once per hostname, so the same ten sellers occupy more than ten slots and every
 * payee below a repeat inherits the gap.
 */
export function incomeRankingSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const top = record.incomeRanking.top;
  if (top.length === 0) return "No payee carried income, so nothing is ranked.";
  const last = top[top.length - 1];
  const hostSlots = last.hostOrderRank;
  const repeated = Math.max(0, hostSlots - top.length);
  const moved = top.filter((row) => row.rankChange > 0);
  const movedList = moved
    .map((row) => `${shortAddress(row.address)} (host ${formatCount(row.hostOrderRank)} → payee ${formatCount(row.rank)})`)
    .join(", ");
  const hostLevel =
    repeated > 0
      ? `In a host-level income list the same ${formatCount(top.length)} payee addresses occupy the first ${formatCount(hostSlots)} slots — ` +
        `${formatCount(repeated)} of those slots repeat a payee already named.`
      : `In a host-level income list the same ${formatCount(top.length)} payee addresses occupy the first ${formatCount(hostSlots)} slots, with no repeat among them.`;
  const moves =
    moved.length > 0
      ? `That is why ${formatCount(moved.length)} of the ten rank higher here than their own best host did: ${movedList}.`
      : "So no rank changes between the host-level list and this one.";
  return `Ranked by each payee's own income. ${hostLevel} ${moves}`;
}

/** The market's order, before the re-rank: the income ranking compared with the transfer order. */
export function incomeVersusTransfersSentence(record: PayeeMarketRecord = PAYEE_MARKET): string {
  const top = record.incomeRanking.top;
  const busiest = [...record.payees].sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address))[0];
  if (!busiest || top.length === 0) return "No payee could be compared across orderings.";
  const ranked = top.find((row) => row.address === busiest.address);
  const place = ranked ? `rank ${formatCount(ranked.rank)} by income` : "outside the top ten by income";
  return (
    `Income and transfers do not agree on the order: ${shortAddress(busiest.address)} leads the transfer ordering ` +
    `(${formatCount(busiest.transfers7d)} de-duplicated transfers) and sits ${place}, on ${formatUsd(busiest.incomeUsd)}.`
  );
}

export const PAYEE_MARKET_LIMITS = [
  "A payee is an address, not a host. The host count is published beside each payee because the directory lists routes, not sellers.",
  "Income is the payee's total, repeated on each of its hosts — it is not one figure per host, and summing a payee's hosts would count the same income more than once (R148). Every earnings figure here is per payee.",
  "The zero address means no address. Its hosts, transfers and income are reported in the no-address block and are in no total; it is never a seller and never a top earner.",
  "One host contributes its volume once, to its primary payTo. A host advertising several accepts is one attribution, not several.",
  "Volume is a 7-day observatory measurement, not x402 calls, and it is not the income total of the whole directory: only hosts with a readable primary payee are counted.",
] as const;

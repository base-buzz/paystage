/**
 * 402board's topic categories (#1271).
 *
 * A category is a dated selection over the observatory provider capture, not a second list of typed
 * names. `scripts/gen-board-categories.mjs` writes `board-categories.generated.json` from the stored
 * capture and derives every total from the selected rows; this module only types, formats and
 * exposes them, so the page cannot invent a count, a volume or a capture date.
 *
 * The two volumes live in the capture itself: `transfers7d` (USDC transfers to payout addresses in
 * the observatory's 7-day window) and `income7dUsd` (its reported income over the same window).
 * Both are the observatory's multi-chain figures, not our Base-mainnet index and not HTTP calls.
 */
import GENERATED from "@/lib/board-categories.generated.json";

export interface CategoryHostRow {
  host: string;
  name: string | null;
  live: boolean;
  /** The observatory's last check date; the live flag is never shown without its age (#1912). */
  checkedAt: string | null;
  priceUsd: number | null;
  transfers7d: number;
  payers7d: number;
  income7dUsd: number;
  networks: string[];
  payoutAddressShared: boolean;
  lastCheck: { httpStatus: number | null; note: string | null } | null;
}

export interface BoardCategory {
  id: string;
  label: string;
  definition: string;
  selection: { fields: string[]; pattern: string; flags: string };
  totals: {
    hosts: number;
    transfers7d: number;
    payers7d: number;
    income7dUsd: number;
    shareOfProviders: number;
  };
  tokenizedEquity: { hosts: string[]; definition: string };
  hosts: CategoryHostRow[];
}

export interface BoardCategoriesSnapshot {
  schema: string;
  capture: {
    at: string;
    source: string;
    snapshot: string;
    sha256: string;
    fileSha256: string;
    providers: number;
    windowDays: number;
    definition: string;
  };
  categories: BoardCategory[];
}

export const BOARD_CATEGORIES = GENERATED as unknown as BoardCategoriesSnapshot;
export const CATEGORY_CAPTURE = BOARD_CATEGORIES.capture;
export const BOARD_CATEGORY_LIST = BOARD_CATEGORIES.categories;

/** The stock/equity/RWA category, found by its stable id. */
export function categoryById(id: string, snapshot: BoardCategoriesSnapshot = BOARD_CATEGORIES): BoardCategory | null {
  return snapshot.categories.find((category) => category.id === id) ?? null;
}

export const STOCK_EQUITY_RWA = categoryById("stock-equity-rwa") as BoardCategory;

const COUNT = new Intl.NumberFormat("en-US");

export function formatCategoryCount(value: number): string {
  return COUNT.format(value);
}

/** `$47.80` — reported income and other dollar totals, two decimals. */
export function formatCategoryUsd(value: number): string {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** A quoted cheapest call: up to four decimals, never fewer than two. */
export function formatCategoryPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "price not stated";
  const trimmed = value.toFixed(4).replace(/0+$/, "");
  const [whole, fraction = ""] = trimmed.split(".");
  return `$${whole}.${fraction.padEnd(2, "0")}`;
}

/** `0.28%` — the category's share of the capture population, from count / providers. */
export function formatCategoryShare(category: BoardCategory, capture = CATEGORY_CAPTURE): string {
  if (capture.providers <= 0) return "0.00%";
  return `${((category.totals.hosts / capture.providers) * 100).toFixed(2)}%`;
}

/** One counted noun with the right singular/plural form. */
export function formatCategoryCounted(count: number, singular: string, plural = `${singular}s`): string {
  return `${formatCategoryCount(count)} ${count === 1 ? singular : plural}`;
}

/** `1 wallet 7d` / `13 wallets 7d` — every payer count says wallet, and one is not "1 wallets". */
export function formatCategoryWallets(count: number): string {
  return `${formatCategoryCounted(count, "wallet")} 7d`;
}

/** `1 transfer 7d` / `178 transfers 7d`. */
export function formatCategoryTransfers(count: number): string {
  return `${formatCategoryCounted(count, "transfer")} 7d`;
}

/** The sentence that names both measured volumes and the capture date they come from. */
export function categoryVolumeSentence(category: BoardCategory, capture = CATEGORY_CAPTURE): string {
  return (
    `${formatCategoryCounted(category.totals.transfers7d, "transfer")} in ${capture.windowDays} days and ` +
    `${formatCategoryUsd(category.totals.income7dUsd)} reported income, observatory capture ${capture.at}.`
  );
}

/** Which rows the category names as tokenized-equity endpoints, derived from the capture's own flag. */
export function tokenizedEquityRows(category: BoardCategory = STOCK_EQUITY_RWA): CategoryHostRow[] {
  const named = new Set(category.tokenizedEquity.hosts.map((host) => host.toLowerCase()));
  return category.hosts.filter((row) => named.has(row.host.toLowerCase()));
}

/** The row's name, or an explicit absence instead of a blank cell. */
export function categoryHostName(row: CategoryHostRow): string {
  return row.name ?? "name not stated";
}

/** Networks shown as short labels; a host with none says so rather than leaving the cell empty. */
export function categoryHostNetworks(row: CategoryHostRow): string {
  return row.networks.length > 0 ? row.networks.join(", ") : "networks not stated";
}

/** The row's networks as separate chips, so a long chain id never trails a comma into a wrap. */
export function categoryHostNetworkList(row: CategoryHostRow): string[] {
  return row.networks.length > 0 ? row.networks : [];
}

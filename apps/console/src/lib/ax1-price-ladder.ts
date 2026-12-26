/**
 * The AX1 Verdict price ladder (#1724), from R658's 2026-12-19 Base scan of the AX1 payee.
 *
 * AX1 lists one price, $0.02, and documents no discount (llms.txt / pricing.md / agents.md all say
 * $0.02; the 402 quote is 20,000 atomic USDC for a Base or a Solana body; openapi has one paid path
 * fixed at 0.02). The payee's USDC transfers show four price points instead: $0.02, $0.0195, $0.019
 * and $0.0185. Their $AX1 balances at the start of the scan window line up with the four Key
 * thresholds (K0 0, K1 750, K2 7,500, K3 60,000): every $0.02 payer was K0, the $0.0195 group was
 * K1 101 of 138, $0.019 K2 26 of 86 and $0.0185 K3 11 + K2 9 of 41. The four prices are exactly
 * 0.02 x (1 - 0.025 x level) -- 0 / 2.5 / 5 / 7.5% -- so the ladder is INFERRED from the Key ladder,
 * not a documented rule. The K0 wallets in the discounted groups are consistent with the paying
 * wallet being the agent's wallet while the Key sits on the owner's wallet.
 *
 * The same scan settles the "Supply Run outside the 449" question: none. Of the 478 Clash payers,
 * 29 have no AX1 transfer at all, and they are $0.001 dust (10,771 transfers) plus a few one-off
 * large payments -- not $0.02 pack buyers; exactly one pack payer outside the AX1 payer set is a
 * single-pack wallet. The Supply Run agents are the 449 pack + $0.01-fee overlap.
 *
 * A price here is an inference with a basis, so every answer carries the basis string beside the
 * number rather than a bare price.
 */

export const AX1_PAYEE = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";

/** The price AX1 publishes. */
export const AX1_LIST_PRICE_USD = 0.02;

/** The date R658 measured the four price points and the Key balances. */
export const AX1_PRICE_MEASURED_ON = "2026-12-19";

export type Ax1KeyLevelName = "K0" | "K1" | "K2" | "K3";

export interface Ax1KeyLevel {
  level: Ax1KeyLevelName;
  /** Minimum $AX1 balance for the level, from console.ax1.vc/token (rulesVersion 1). */
  minAx1: number;
  /** Weekly scored-run cap the Key page documents; null means no cap. */
  weeklyScoredRunCap: number | null;
  /** Percent off the $0.02 list price, as the four price points step. */
  discountPct: number;
  /** The observed Verdict price at this level. */
  priceUsd: number;
  /** The price as the payee page prints it. */
  priceLabel: string;
}

function priceAt(level: number): number {
  // The observed points, to the cent-mille: 0.02, 0.0195, 0.019, 0.0185.
  return Math.round(AX1_LIST_PRICE_USD * (1 - 0.025 * level) * 1e6) / 1e6;
}

function label(value: number): string {
  return `$${value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export const AX1_KEY_LADDER: readonly Ax1KeyLevel[] = [
  { level: "K0", minAx1: 0, weeklyScoredRunCap: 300, discountPct: 0, priceUsd: priceAt(0), priceLabel: label(priceAt(0)) },
  { level: "K1", minAx1: 750, weeklyScoredRunCap: 1_500, discountPct: 2.5, priceUsd: priceAt(1), priceLabel: label(priceAt(1)) },
  { level: "K2", minAx1: 7_500, weeklyScoredRunCap: 6_000, discountPct: 5, priceUsd: priceAt(2), priceLabel: label(priceAt(2)) },
  { level: "K3", minAx1: 60_000, weeklyScoredRunCap: null, discountPct: 7.5, priceUsd: priceAt(3), priceLabel: label(priceAt(3)) },
];

export const AX1_FOUR_PRICE_LABELS = AX1_KEY_LADDER.map((entry) => entry.priceLabel).join(" / ");

export interface Ax1KeyPrice {
  level: Ax1KeyLevelName;
  minAx1: number;
  priceUsd: number;
  priceLabel: string;
  listPriceUsd: number;
  discountPct: number;
  /** One line naming the price and why it is that price; printed beside the number. */
  basis: string;
}

/** Balances are $AX1 whole tokens; an absent or non-finite balance is read as K0, never as a discount. */
function normaliseBalance(balanceAx1: number): number {
  return typeof balanceAx1 === "number" && Number.isFinite(balanceAx1) && balanceAx1 > 0 ? balanceAx1 : 0;
}

/** The Key level a wallet's $AX1 balance reaches: the highest threshold at or below it. */
export function ax1KeyLevelForBalance(balanceAx1: number): Ax1KeyLevel {
  const balance = normaliseBalance(balanceAx1);
  let reached = AX1_KEY_LADDER[0];
  for (const entry of AX1_KEY_LADDER) if (balance >= entry.minAx1) reached = entry;
  return reached;
}

/**
 * The price a wallet pays and its basis. A K3 wallet (>= 60,000 $AX1) is $0.0185 at 7.5% off; a K0
 * wallet (< 750 $AX1) is the $0.02 list price. The basis says the discount is inferred, because it is.
 */
export function ax1VerdictPriceForBalance(balanceAx1: number): Ax1KeyPrice {
  const entry = ax1KeyLevelForBalance(balanceAx1);
  const basis =
    entry.discountPct === 0
      ? `${entry.level} (>= ${entry.minAx1.toLocaleString("en-US")} $AX1): the $0.02 list price, no Key discount`
      : `${entry.level} (>= ${entry.minAx1.toLocaleString("en-US")} $AX1): ${entry.discountPct}% below the $0.02 list price -- inferred from the $AX1 Key ladder, not documented`;
  return {
    level: entry.level,
    minAx1: entry.minAx1,
    priceUsd: entry.priceUsd,
    priceLabel: entry.priceLabel,
    listPriceUsd: AX1_LIST_PRICE_USD,
    discountPct: entry.discountPct,
    basis,
  };
}

/** True for the AX1 payee, in any case spelling. */
export function isAx1Payee(address: string): boolean {
  return address.trim().toLowerCase() === AX1_PAYEE;
}

/** The one-line note the payee page prints: the list price, the four effective prices and their basis. */
export function ax1PriceLadderNote(): string {
  const points = AX1_KEY_LADDER.map((entry) => `${entry.priceLabel} at ${entry.level}`).join(", ");
  return `Effective Verdict prices ${points}, beside the ${label(AX1_LIST_PRICE_USD)} list price -- 2.5% steps matching the $AX1 Key thresholds 0/750/7,500/60,000. AX1's docs list only $0.02: the effective prices are inferred from the Key ladder, not documented.`;
}

/** The value line: the four effective prices, short enough to stay inside a figure card. */
export function ax1PriceLadderValue(): string {
  return AX1_FOUR_PRICE_LABELS;
}

/** R658's Supply Run answer, as measured counts, with the source window. */
export const AX1_SUPPLY_RUN = {
  clashPayers: 478,
  overlapPayers: 449,
  clashOnlyPayers: 29,
  clashOnlyTransfers: 10_959,
  clashOnlyUsd: 1_396.88,
  clashOnlyDustTransfers: 10_771,
  clashOnlyDustPriceUsd: 0.001,
  packWalletsOutsideAx1: 1,
  measuredOn: AX1_PRICE_MEASURED_ON,
} as const;

/** The Supply Run answer with its numbers, so the page never says "none" without the reason. */
export function ax1SupplyRunNote(): string {
  const run = AX1_SUPPLY_RUN;
  return `None measured outside the ${run.overlapPayers}: of ${run.clashPayers} Clash payers, ${run.clashOnlyPayers} have no AX1 transfer, and they are $${run.clashOnlyDustPriceUsd.toFixed(3)} dust (${run.clashOnlyDustTransfers.toLocaleString("en-US")} transfers) plus one-off large payments -- not pack buyers; ${run.packWalletsOutsideAx1} single-pack wallet pays outside the AX1 set. Supply Run is the ${run.overlapPayers} pack + $0.01-fee overlap.`;
}

/** The value line for the Supply Run answer. */
export function ax1SupplyRunValue(): string {
  return `none outside the ${AX1_SUPPLY_RUN.overlapPayers} overlap`;
}

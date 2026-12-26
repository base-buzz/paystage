import AX1_PRICES_JSON from "@/lib/ax1-prices.generated.json";

/**
 * The AX1 Verdict price ladder (#1724), read from the dated R658 artifact mirror.
 *
 * The $0.02 list price is documented. The four effective Verdict prices — $0.02 at K0,
 * $0.0195 at K1, $0.019 at K2 and $0.0185 at K3 — are the $0.02 list price discounted in
 * 2.5% steps matching the $AX1 Key balance thresholds 0 / 750 / 7,500 / 60,000. That ladder
 * is INFERRED from the payers' $AX1 balances at window start (the $0.02 cohort is 100% K0)
 * and is NOT documented: AX1's docs list $0.02 alone and describe Keys as weekly scored-run
 * caps (300 / 1,500 / 6,000 / none), not as a price discount.
 */

export type Ax1KeyLevel = "K0" | "K1" | "K2" | "K3";

export interface Ax1LadderRow {
  level: Ax1KeyLevel;
  threshold: number;
  thresholdLabel: string;
  weeklyScoredRunCap: number | null;
  weeklyScoredRunCapLabel: string;
  discountPct: number;
  listPriceUsd: number;
  effectivePriceUsd: number;
  documented: boolean;
  inferred: boolean;
  observedAtWindowStart: Record<string, number>;
  observedAtWindowEnd: Record<string, number>;
  walletsAtLevelAtStart: number;
  wallets: number;
  levelSharePctStart: number;
  calls: number;
  usd: number;
  medianCalls: number;
}

export interface Ax1PricesArtifact {
  schema: string;
  measuredOn: string;
  measuredAt?: string;
  measuredNzdt?: string;
  source: string;
  window: { from: number; to: number; fromAt: string; toAt: string };
  payees: { ax1: string; clash: string };
  scan: { transfers: number; payers: number; amounts: Record<string, number> };
  listPriceUsd: number;
  priceStepPct: number;
  documented: {
    priceUsd: number;
    verdict: string;
    quote: string;
    openapi: string;
    discountDocumented: boolean;
    keysDocumentedAs: string;
  };
  keyLadder: {
    token: string;
    thresholds: Record<Ax1KeyLevel, number>;
    weeklyScoredRunCap: Record<Ax1KeyLevel, number | null>;
    source: string;
  };
  priceLadder: Ax1LadderRow[];
  supplyRunOutside: {
    answer: string;
    clashOnlyPayers: number;
    clashOnlyTransfers: number;
    clashOnlyUsd: number;
    clashOnlyAmounts: Record<string, number>;
    dustAmountUsd: number;
    dustTransfers: number;
    packPayersOutsideAx1: number;
    packWalletsOutsideAx1: string[];
    clash02PackPayers: number;
    ax1FeePayers: number;
    bothPackAndFee: number;
    packPayersWithoutFee: string[];
    hourlyCadenceOutside449: boolean;
    statement: string;
  };
  labels: {
    list: string;
    effective: string;
    basis: string;
    supplyRunAnswer: string;
    statement: string;
    supplyRunStatement: string;
  };
}

export interface WalletPriceLabel {
  address: string | null;
  ax1Balance: number;
  keyLevel: Ax1KeyLevel;
  threshold: number;
  discountPct: number;
  priceUsd: number;
  listPriceUsd: number;
  basis: string;
  priceDocumented: boolean;
  discountDocumented: boolean;
  ladderDocumented: boolean;
}

export const AX1_PAYEE = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";
export const AX1_PRICES = AX1_PRICES_JSON as Ax1PricesArtifact;
export const AX1_LIST_PRICE_USD = 0.02;
export const AX1_KEY_LEVELS: readonly Ax1KeyLevel[] = ["K0", "K1", "K2", "K3"];
export const AX1_KEY_THRESHOLDS: Record<Ax1KeyLevel, number> = { K0: 0, K1: 750, K2: 7500, K3: 60000 };
export const AX1_DISCOUNT_PCT: Record<Ax1KeyLevel, number> = { K0: 0, K1: 2.5, K2: 5, K3: 7.5 };
export const AX1_PRICE_BY_LEVEL: Record<Ax1KeyLevel, number> = { K0: 0.02, K1: 0.0195, K2: 0.019, K3: 0.0185 };

const formatInt = (value: number) => value.toLocaleString("en-US");

export function isAx1Payee(address: string): boolean {
  return address.trim().toLowerCase() === AX1_PAYEE;
}

export function formatAx1Usd(value: number): string {
  return `$${value}`;
}

/** The $AX1 Key level for a balance, or null when the balance is not a finite non-negative number. */
export function levelForBalance(balance: number): Ax1KeyLevel | null {
  if (!Number.isFinite(balance) || balance < 0) return null;
  for (const level of [...AX1_KEY_LEVELS].reverse()) {
    if (balance >= AX1_KEY_THRESHOLDS[level]) return level;
  }
  return null;
}

export function effectivePriceForLevel(level: Ax1KeyLevel): number {
  const index = AX1_KEY_LEVELS.indexOf(level);
  if (index < 0) return NaN;
  return Number((AX1_LIST_PRICE_USD * (1 - (AX1_PRICES.priceStepPct / 100) * index)).toFixed(4));
}

/** Label the price a wallet pays and its basis; the $AX1 Key ladder is inferred, not documented. */
export function walletPriceBasis(input: { address?: string; ax1Balance: number }): WalletPriceLabel | null {
  const keyLevel = levelForBalance(input.ax1Balance);
  if (!keyLevel) return null;
  const discountPct = AX1_DISCOUNT_PCT[keyLevel];
  const priceUsd = effectivePriceForLevel(keyLevel);
  const threshold = AX1_KEY_THRESHOLDS[keyLevel];
  const basis =
    keyLevel === "K0"
      ? `K0 (≥0 $AX1) · 0% step · pays ${formatAx1Usd(priceUsd)} — the $0.02 list price is documented, and the K0 mapping is inferred from the $AX1 Key ladder (not documented)`
      : `${keyLevel} (≥${formatInt(threshold)} $AX1) · ${discountPct}% off the $0.02 list price = ${formatAx1Usd(priceUsd)} — inferred from the $AX1 Key ladder, not documented`;
  return {
    address: input.address ?? null,
    ax1Balance: input.ax1Balance,
    keyLevel,
    threshold,
    discountPct,
    priceUsd,
    listPriceUsd: AX1_LIST_PRICE_USD,
    basis,
    priceDocumented: keyLevel === "K0",
    discountDocumented: false,
    ladderDocumented: false,
  };
}

export function ax1LadderRow(level: Ax1KeyLevel): Ax1LadderRow | undefined {
  return AX1_PRICES.priceLadder.find((row) => row.level === level);
}

export interface K0InDiscountedGroup {
  level: Ax1KeyLevel;
  threshold: number;
  k0AtWindowStart: number;
  wallets: number;
}

/** The K0 wallets counted inside the K1-K3 cohorts at window start: a wallet can hold 0 $AX1 and still be in a discounted group. */
export function k0InDiscountedGroups(): K0InDiscountedGroup[] {
  return AX1_PRICES.priceLadder
    .filter((row) => row.level !== "K0")
    .map((row) => ({
      level: row.level,
      threshold: row.threshold,
      k0AtWindowStart: row.observedAtWindowStart.K0 ?? 0,
      wallets: row.wallets,
    }))
    .filter((row) => row.k0AtWindowStart > 0);
}

/**
 * The caveat the ladder needs: a group's price is not a claim that every wallet in it holds a Key.
 * At window start K0 wallets appear inside the K1-K3 cohorts (36 of 138, 55 of 86, 20 of 41), so the
 * effective price is the group's, not a per-wallet balance rule.
 */
export function k0InDiscountedGroupCaveat(): string {
  const groups = k0InDiscountedGroups();
  const parts = groups.map((g) => `${formatInt(g.k0AtWindowStart)} of ${formatInt(g.wallets)} ${g.level} payers`);
  return (
    `K0 wallets also sit inside the discounted groups: at window start ${parts.join(", ")} held 0 $AX1, ` +
    "so the group's effective price is not a per-wallet balance rule."
  );
}

/**
 * Supply Run's own pricing, from AX1's Console config (R453, read 2026-12-19): the Clash of
 * Coins resource pack is $0.02 and the Console quest fee is $0.01 per hourly run, so a Supply
 * Run costs $0.03 an hour at its own list prices. The Key discount above is the Verdict price
 * ladder and does not change these two.
 */
export const SUPPLY_RUN_PACK_PRICE_USD = 0.02;
export const SUPPLY_RUN_FEE_USD = 0.01;
export const SUPPLY_RUN_RUN_PRICE_USD = Number((SUPPLY_RUN_PACK_PRICE_USD + SUPPLY_RUN_FEE_USD).toFixed(2));

export function supplyRunPriceSentence(): string {
  return (
    `Supply Run is priced separately, at its own list prices: the ${formatAx1Usd(SUPPLY_RUN_PACK_PRICE_USD)} Clash of Coins resource pack ` +
    `plus the ${formatAx1Usd(SUPPLY_RUN_FEE_USD)} AX1 quest fee per hourly run = ${formatAx1Usd(SUPPLY_RUN_RUN_PRICE_USD)} a run. ` +
    "The $AX1 Key discount applies to the Verdict price, not to these."
  );
}

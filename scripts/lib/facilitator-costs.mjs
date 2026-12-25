/**
 * The facilitator-cost model, shared by the generator, the page module and the tests (#1097).
 *
 * Rule 28's two-part guard lives here: `assertQuote` is the **source assertion** (the generator exits 10 when the
 * provider's sentence changes), and the fee/margin functions are the **boundary-fixture** half (gas × 1.3, the
 * first 1,000 settlements per receiving wallet free, the $0.001 credit). `provenanceProblems` is the row's own
 * check: a constant in the generated file with no URL and no read date is a number without a way to check it.
 *
 * Nothing here fetches. The generator owns the network; this file is pure so a test can hold it still.
 */

/** The sentence the fee model is built on, verbatim from `https://payai.network/llms.txt`. */
export const EXPECTED_QUOTE =
  "PayAI's facilitator fee is per settlement, never a percentage of the amount moved. You start with 1,000 free credits, counted per receiving wallet. After that, $1 buys 1,000 credits ($0.001 per credit). Each settlement costs the network's on-chain gas plus 30%, paid in credits and refreshed daily from what the facilitator actually pays (usually a fraction of a cent per payment; testnets are free).";

/** The substring R24 quoted; the full sentence above is the asserted span. */
export const QUOTED_SUBSTRING =
  "Each settlement costs the network's on-chain gas plus 30%, paid in credits and refreshed daily from what the facilitator actually pays";

export const QUOTE_URL = "https://payai.network/llms.txt";
export const GAS_RPC_URL = "https://mainnet.base.org";
export const ETH_USD_URL = "https://api.coinbase.com/v2/prices/ETH-USD/spot";

/** A USDC transfer measured at 53,810 gas on Base; the 65,000-gas planning figure is a round-up of it. */
export const SAMPLE_TX_HASH = "0x1c29661b4bbd3a1e00f81e34b816a4d9ab64d9efc05a9cdc28d11a1fd84cfd36";
export const GAS_PER_SETTLEMENT = 65_000;
export const BLOCKS_SAMPLED = 1_025;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fail when the provider's sentence is no longer the sentence the model was built on.
 *
 * This is deliberately an exact substring match, not a keyword check: "gas plus 30%" becoming "gas plus 20%" is
 * exactly the drift a keyword check would wave through, and a correct implementation of a stale rule is still wrong.
 */
export function assertQuote(sourceText) {
  if (typeof sourceText !== "string" || !sourceText.includes(EXPECTED_QUOTE)) {
    throw new Error(
      "facilitator-costs: the quoted sentence no longer appears verbatim at " +
        QUOTE_URL +
        " — the fee model is stale; re-read the source and update EXPECTED_QUOTE and the source excerpt together",
    );
  }
  return EXPECTED_QUOTE;
}

/** Every object carrying a numeric constant must carry its own source URL and a YYYY-MM-DD read date. */
export function provenanceProblems(node, path = "root") {
  const problems = [];
  if (Array.isArray(node)) {
    node.forEach((item, index) => problems.push(...provenanceProblems(item, `${path}[${index}]`)));
    return problems;
  }
  if (!node || typeof node !== "object") return problems;

  const numeric = Object.entries(node).filter(([, value]) => typeof value === "number" && Number.isFinite(value));
  if (numeric.length > 0 && node.derived !== true) {
    const names = numeric.map(([key]) => key).join(", ");
    if (typeof node.url !== "string" || !/^https?:\/\//.test(node.url)) {
      problems.push(`${path} carries ${names} but no http(s) url`);
    }
    if (typeof node.readOn !== "string" || !DATE_RE.test(node.readOn)) {
      problems.push(`${path} carries ${names} but no YYYY-MM-DD readOn`);
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === "object") problems.push(...provenanceProblems(value, `${path}.${key}`));
  }
  return problems;
}

export function assertEveryConstantSourced(doc) {
  const problems = provenanceProblems(doc);
  if (problems.length > 0) {
    throw new Error(`facilitator-costs: unsourced constant(s):\n  ${problems.join("\n  ")}`);
  }
  return doc;
}

/** Nearest-rank percentile over a list, sorted in place on a copy. Each value is a value some block paid. */
export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) throw new Error("percentile: empty sample");
  if (!(p > 0 && p <= 100)) throw new Error(`percentile: ${p} is outside (0, 100]`);
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/**
 * `fee = gasUsed × gasPriceWei × ETH/USD × multiplier`, where the multiplier is 1.3 for the 30% and the
 * safety multipliers (1, 10, 30, 100) are scenarios, never a spot price remembered from a previous day.
 */
export function feeUsd({ gasPriceWei, gasPerSettlement, ethUsd, multiplier = 1.3 }) {
  for (const [name, value] of Object.entries({ gasPriceWei, gasPerSettlement, ethUsd, multiplier })) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new Error(`feeUsd: ${name} must be a non-negative finite number`);
    }
  }
  return (gasPriceWei * gasPerSettlement * ethUsd * multiplier) / 1e18;
}

/** The first 1,000 settlements per receiving wallet cost nothing; the 1,001st costs the fee. */
export function isFreeTier(walletSettlementIndex, freeSettlements = 1000) {
  if (!Number.isInteger(walletSettlementIndex) || walletSettlementIndex < 1) {
    throw new Error("isFreeTier: settlement index must be a positive integer (1 = first settlement)");
  }
  return walletSettlementIndex <= freeSettlements;
}

/** The fee actually charged for one settlement, with the free tier applied. */
export function feeUsdForSettlement(input, walletSettlementIndex, freeSettlements = 1000) {
  return isFreeTier(walletSettlementIndex, freeSettlements) ? 0 : feeUsd(input);
}

/** The USD value of the free tier: 1,000 free settlements × $0.001 per credit = $1. */
export function freeTierUsd(creditUsd = 0.001, freeSettlements = 1000) {
  return creditUsd * freeSettlements;
}

/** The price at which a settlement's fee consumes the whole payment: the fee itself. */
export function breakEvenUsd(input) {
  return feeUsd(input);
}

/** Margin in USD, positive when the price clears the fee and negative when the fee exceeds it. */
export function marginUsd(priceUsd, fee) {
  if (!(priceUsd > 0)) throw new Error("marginUsd: price must be positive");
  return priceUsd - fee;
}

/** Margin as a share of the price; `-0.5` means the fee eats 150% of the price. */
export function marginShare(priceUsd, fee) {
  return marginUsd(priceUsd, fee) / priceUsd;
}

/** How many quoted prices sit below a break-even line — the count behind "x% of priced providers". */
export function countBelow(prices, thresholdUsd) {
  if (!Array.isArray(prices)) throw new Error("countBelow: prices must be an array");
  return prices.filter((price) => typeof price === "number" && price < thresholdUsd).length;
}

/**
 * The over-cap rule shown beside the market price band (#1854).
 *
 * One source of truth: the dated cap table and the rule sentence are exported by
 * `@paystage/preflight` so the guard and the board cannot state different caps or different
 * settlement facts. The caps are the seller's documentation (`x402.orthogonal.com` routes), the
 * over-cap quotes are the live 402s R822 measured on 2026-12-21, and the rule is a buyer caution:
 * the 402 amount is the price signed — settlement equals the quote, with no refund in the exact
 * scheme. The cap is never enforced by clamping the quote.
 */
import {
  DOCUMENTED_CAPS,
  OVER_CAP_RULE_HEADLINE,
  OVER_CAP_SOURCE_DATE,
  overCapRuleSentence,
  type DocumentedCap,
} from "@paystage/preflight";

export const MARKET_OVER_CAP_HEADLINE = OVER_CAP_RULE_HEADLINE;
export const MARKET_OVER_CAP_DATE = OVER_CAP_SOURCE_DATE;
export const MARKET_OVER_CAP_ROWS: readonly DocumentedCap[] = DOCUMENTED_CAPS;

/** The dated sentence rendered in the market tab's inflow (price) band panel. */
export function marketOverCapSentence(): string {
  return overCapRuleSentence();
}

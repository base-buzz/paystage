/**
 * The one published label for the observatory's `transfers7d` field (#940 / R169).
 *
 * `transfers7d` is not a transaction count a reader may compare with a chain or with our own events index. It
 * is the x402 Observatory's **reported** transfer count over its 7-day window, and an on-chain sample of the top
 * payees runs about 5.8× lower than the field implies (R169, 2026-12-06). The ranking survives because it is one
 * consistent measure applied to every seller; the absolute figure does not.
 *
 * So the field is published as a **relative index**: the unit is the observatory's reported 7-day count, the range
 * is a whole number of 0 or more with no upper bound, and it is not a 0–1 score, not a count of calls and not
 * settled value. Every surface that prints the value or the word "transfers" beside it imports this module, and
 * `tests/transfers-index-label.test.ts` fails if a published surface prints the bare value again.
 */

/** The short label printed beside every count: it names the measure, not just the noun. */
export const TRANSFERS_INDEX_LABEL = "reported transfers · relative index";

/** What the number is a count of. */
export const TRANSFERS_INDEX_UNIT = "the x402 Observatory's reported USDC transfers in its 7-day window";

/** The range, stated so a reader cannot mistake it for a bounded score. */
export const TRANSFERS_INDEX_RANGE = "a whole number of 0 or more with no upper bound, not a 0–1 score";

/**
 * #1944: the sourced definition from #1042, carried into the console beside every 7-day transfer
 * figure. The source documents its *income* number on Base over 7 days; the event and chain of
 * `transfers7d` are documented nowhere (R256, read 2026-12-12). The URL and the read date travel
 * with the sentence (rule 28), and this is the one copy every surface imports.
 */
export const TRANSFERS_DEFINITION_SOURCE = "https://logicnodes.io/observatory";
export const TRANSFERS_DEFINITION_READ_AT = "2026-12-12";
export const TRANSFERS_DEFINITION_CORE =
  "USDC received by the payout address on Base over 7 days — the source's own income definition, " +
  `${TRANSFERS_DEFINITION_SOURCE}, read ${TRANSFERS_DEFINITION_READ_AT}; the event and chain of ` +
  "transfers7d are not documented by the source; not an x402 call count";

/** The full definition, for a note printed once per page rather than beside every cell. */
export const TRANSFERS_INDEX_NOTE =
  `The transfer figure is a relative index — ${TRANSFERS_INDEX_LABEL}: ${TRANSFERS_INDEX_UNIT}, ${TRANSFERS_INDEX_RANGE}. ` +
  "It is not settled value — an on-chain sample of the top payees runs about 5.8× lower than the field implies " +
  "(R169, 2026-12-06).";

/**
 * `1,234 reported transfers · relative index` — a value with its label, never a bare count.
 * A missing value says so rather than becoming a zero.
 */
export function transfersIndexCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return `${TRANSFERS_INDEX_LABEL}: unknown`;
  return `${value.toLocaleString("en-US")} ${TRANSFERS_INDEX_LABEL}`;
}

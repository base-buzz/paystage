/**
 * The copy guard behind #776 and #777: a published sentence may not use `uptime72h` at all and may
 * not use `live` as a host attribute at all, and may not date a price by `checkedAt`.
 *
 * #777/R126: 98% of the hosts the flag called live read exactly 100.0 uptime, and 6 of 25 probed
 * hosts did not answer 200 at their root. A 100.0 that every host shares is a field that never
 * changed, not a measurement, so a date does not make it publishable — the sentence must state what
 * was measured ("answered a 402 on <date>", "last checked <date>, answered/not") or `unchecked`.
 *
 * R125 found `uptime72h`, `live` and `checkedAt` moved on none of the hosts it compared, while
 * `cheapestUsd` moved on 22 of 5,005. A frozen field may still be published, but only beside the
 * date that says how old it is; a moving price may not be dated by a field that never moves.
 *
 * The rules are deliberately textual and narrow: `live` is checked only when the sentence also
 * names the thing it is a claim about (host, seller, path, price, observatory, flag), so "live feed"
 * and "live, paid per call" do not trip it. A date no longer makes the word publishable: #777 asks
 * for the measurement itself.
 */

export const RECORD_DATE = "2026-11-20";
export const PROBE_DATE = "2026-12-05";

const CLAIM_SUBJECT = /\b(?:host|hosts|seller|sellers|price|prices|observatory|flag|checkedat|path|paths|page|pages)\b/i;
/**
 * #777: `live` as a word, never the TLD in a hostname (`api.nctr.live`) or a URL path. The lookarounds
 * are the difference between a published verdict and a seller's domain.
 */
const LIVE_VERDICT = /(?<![./\w-])live(?![\w-]|\.\w)/i;
/** A price figure is checked only beside the population it names (price/prices/median/p50/p90). */
const PRICE_WORD = /\b(?:price|prices|median|p50|p90|cheapestusd)\b/i;
const DATE_WORD = /\b(?:date|dated|dates|stamp|stamped|as of)\b/i;
const NEGATION = /\b(?:not|never|cannot|can't|rather than|instead of)\b/i;
/** Split rendered or source copy into sentence-sized pieces. */
export function sentencesOf(text: string): string[] {
  return String(text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Return the sentences that break #776's copy rules.
 *
 * Each result names the rule, so a failure points at the fix rather than at a regex.
 */
export function findUnsafeSentences(text: string): { rule: string; sentence: string }[] {
  const problems: { rule: string; sentence: string }[] = [];
  for (const sentence of sentencesOf(text)) {
    const lower = sentence.toLowerCase();

    if (/\buptime_?72h\b/.test(lower)) {
      problems.push({ rule: "uptime72h is never published — a modal 100.0 is a field that never changed, not a measurement", sentence });
    }
    if (LIVE_VERDICT.test(sentence) && CLAIM_SUBJECT.test(sentence)) {
      problems.push({ rule: "a bare live verdict on a host/seller/path — publish what was measured (answered/not-answered/unchecked) instead", sentence });
    }
    if (PRICE_WORD.test(sentence) && /\bcheckedat\b/i.test(sentence) && DATE_WORD.test(sentence) && !NEGATION.test(sentence)) {
      problems.push({ rule: "a price dated by checkedAt, a record date that does not move with the price", sentence });
    }
  }
  return problems;
}

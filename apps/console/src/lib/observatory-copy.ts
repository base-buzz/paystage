/**
 * The copy guard behind #776: a published sentence may not use `uptime72h` or the observatory's
 * `live` flag without the 2026-11-20 record date or a probe of our own, and may not date a price by
 * `checkedAt`.
 *
 * R125 found `uptime72h`, `live` and `checkedAt` moved on none of the hosts it compared, while
 * `cheapestUsd` moved on 22 of 5,005. A frozen field may still be published, but only beside the
 * date that says how old it is; a moving price may not be dated by a field that never moves.
 *
 * The rules are deliberately textual and narrow: `live` is checked only when the sentence also
 * names the thing it is a claim about (host, seller, price, observatory, flag), so "live feed" and
 * "live, paid per call" do not trip it. #778/R127 adds the second acceptable evidence for liveness:
 * a listed path answering, which is our own probe and does not need the frozen record date.
 */

export const RECORD_DATE = "2026-11-20";
export const PROBE_DATE = "2026-12-05";

const CLAIM_SUBJECT = /\b(?:host|hosts|seller|sellers|price|prices|observatory|flag|checkedat)\b/i;
const PRICE_WORD = /\b(?:price|prices|median|p50|p90|cheapestusd)\b/i;
const DATE_WORD = /\b(?:date|dated|dates|stamp|stamped|as of)\b/i;
const NEGATION = /\b(?:not|never|cannot|can't|rather than|instead of)\b/i;
/**
 * #778/R127: liveness can also be our own **path** probe, so the sentence says the listed path answered
 * rather than naming the frozen 2026-11-20 date. The wording is the evidence: "path answering" is a probe
 * we ran, while a bare "hosts are live" still has none.
 */
const DATED = new RegExp(`${RECORD_DATE}|${PROBE_DATE}|probe|re-prob|our own|page-derived|path answer(?:ing|ed)`, "i");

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
    const dated = DATED.test(sentence);

    if (/\buptime_?72h\b/.test(lower) && !dated) {
      problems.push({ rule: "uptime72h without its 2026-11-20 record date or a probe of our own", sentence });
    }
    if (/\blive\b/.test(lower) && CLAIM_SUBJECT.test(sentence) && !dated) {
      problems.push({ rule: "observatory live flag without its 2026-11-20 record date or a probe of our own", sentence });
    }
    if (PRICE_WORD.test(sentence) && /\bcheckedat\b/i.test(sentence) && DATE_WORD.test(sentence) && !NEGATION.test(sentence)) {
      problems.push({ rule: "a price dated by checkedAt, a record date that does not move with the price", sentence });
    }
  }
  return problems;
}

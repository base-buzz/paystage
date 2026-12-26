/**
 * #1568 — the census funnel: hosts → priced → answering 402 → payee → seller.
 *
 * A census host is not a seller. The census counts hostnames; a host is a seller only when it
 * has a price, a 402 and a payee, and each of those is a separate, dated measurement. The
 * funnel publishes the five counts with the gap between them, so a reader sees the 6,590
 * hosts shrink to 4,022 sellers instead of reading the top count as a seller count.
 *
 * The data is `census-funnel.generated.json`, a copied snapshot of the ops artifact
 * `docs/state/census-funnel-2026-12-17.json` (derived by `bin/check-census-funnel.mjs` in the
 * ops repo from the host census, the 2026-12-14 sweep join and the 2026-12-16 clean pass).
 * This repo holds no census volume, so the guard re-checks what is checkable from the copy:
 * the steps' internal arithmetic, the unchecked-vs-dead wording and the seller-count rule.
 *
 * Three rules the copy may not break:
 *
 *   - **a host with no `lastCheck` is unchecked, not dead.** It was never probed, or dropped
 *     from the probe; it is unknown, and the page says so in those words.
 *   - **"seller" is used only for the payee + 402 count** (the price + 402 + payee step). The
 *     6,590 census hosts are not sellers, and the 4,829 hosts answering 402 are not sellers.
 *   - **a seller count over the census host count is refused.** A count larger than the
 *     population it claims to be drawn from is a host count or a unit error, not a seller count.
 */

export const CENSUS_FUNNEL_SCHEMA = "census-funnel/v1";

/** The five steps, in funnel order. The last is the seller count. */
export const FUNNEL_STEP_KEYS = Object.freeze(["hosts", "priced", "answering402", "payee", "allThree"]);

const count = (value) => Number(value).toLocaleString("en-US");

const isCount = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * The seller count a surface must use: the price + 402 + payee step.
 *
 * `hosts` is the census population the count is drawn from. Returns a list of problems, empty
 * when the value is acceptable.
 */
export function sellerCountProblems(value, { hosts, sellerCount } = {}) {
  const problems = [];
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").trim());
    if (!Number.isFinite(parsed)) return [`refused: "${value}" is not a number`];
    value = parsed;
  }
  if (!isCount(value)) return [`refused: "${String(value)}" is not a non-negative integer count`];
  if (isCount(hosts) && value > hosts) {
    problems.push(
      `refused: seller count ${count(value)} is over the ${count(hosts)} census hosts — a host count or a unit error, not a seller count`,
    );
  }
  if (isCount(sellerCount) && value !== sellerCount) {
    problems.push(
      `refused: seller count ${count(value)} is not the price + 402 + payee count (${count(sellerCount)}); a host is not a seller until it has all three`,
    );
  }
  return problems;
}

/** Read a seller count out of a JSON record, wherever a surface stores it. */
export function sellerCountFromRecord(record) {
  const candidates = [
    record?.seller?.count,
    record?.counts?.allThree,
    record?.sellerCount,
    record?.counts?.sellerCount,
  ];
  for (const candidate of candidates) if (isCount(candidate)) return candidate;
  return null;
}

/**
 * Problems in the funnel artifact itself: the steps decrease, each gap is the difference
 * between consecutive counts, the seller count is the last step, and the unchecked sentence
 * calls the hosts unchecked rather than dead.
 */
export function funnelArtifactProblems(artifact) {
  const problems = [];
  if (!artifact || typeof artifact !== "object") return ["census funnel artifact is not an object"];
  if (artifact.schema !== CENSUS_FUNNEL_SCHEMA) {
    problems.push(`schema is "${String(artifact.schema)}", expected ${CENSUS_FUNNEL_SCHEMA}`);
  }
  const steps = Array.isArray(artifact.steps) ? artifact.steps : [];
  if (steps.length !== FUNNEL_STEP_KEYS.length) {
    problems.push(`steps[] has ${steps.length} entries, expected ${FUNNEL_STEP_KEYS.length}`);
  }
  if (steps.map((step) => step.key).join(",") !== FUNNEL_STEP_KEYS.join(",")) {
    problems.push(`steps[] keys are ${steps.map((step) => step.key).join(",")}, expected ${FUNNEL_STEP_KEYS.join(",")}`);
  }
  const hosts = artifact.counts?.hosts;
  if (!isCount(hosts) || hosts <= 0) problems.push("counts.hosts is not a positive census host count");
  for (const step of steps) {
    if (!isCount(step.count)) problems.push(`${String(step.key)}: count ${String(step.count)} is not a count`);
    if (isCount(hosts) && step.count > hosts) {
      problems.push(`${step.key}: count ${count(step.count)} is over the ${count(hosts)} census hosts`);
    }
    if (step.source === undefined || String(step.source).trim() === "") problems.push(`${step.key}: no source`);
  }
  for (let index = 1; index < steps.length; index += 1) {
    const previous = steps[index - 1];
    const step = steps[index];
    const gap = previous.count - step.count;
    if (step.gapFromPrevious !== gap) {
      problems.push(`${step.key}: gapFromPrevious ${String(step.gapFromPrevious)} is not ${previous.key} − ${step.key} = ${gap}`);
    }
    if (gap < 0) problems.push(`${step.key}: ${count(step.count)} is larger than ${previous.key} ${count(previous.count)}`);
  }
  if (steps[0] && steps[0].gapFromPrevious !== null) problems.push("hosts: the first step must have a null gap");
  const expectedGaps = {
    hostsToPriced: steps[0]?.count - steps[1]?.count,
    pricedToAnswering402: steps[1]?.count - steps[2]?.count,
    answering402ToPayee: steps[2]?.count - steps[3]?.count,
    payeeToAllThree: steps[3]?.count - steps[4]?.count,
  };
  for (const [key, want] of Object.entries(expectedGaps)) {
    if (artifact.gaps?.[key] !== want) problems.push(`gaps.${key} is ${String(artifact.gaps?.[key])}, expected ${want}`);
  }
  const allThree = steps.at(-1)?.count;
  if (artifact.seller?.count !== allThree) {
    problems.push(`seller.count ${String(artifact.seller?.count)} is not the last step (${String(allThree)})`);
  }
  if (artifact.seller?.step !== "allThree") problems.push(`seller.step is "${String(artifact.seller?.step)}", expected allThree`);
  if (isCount(hosts) && isCount(artifact.seller?.count) && artifact.seller.count > hosts) {
    problems.push(`seller.count ${count(artifact.seller.count)} is over the ${count(hosts)} census hosts`);
  }
  if (!/unchecked/i.test(String(artifact.unchecked?.sentence ?? ""))) {
    problems.push("unchecked.sentence does not call the lastCheck-less hosts unchecked");
  }
  if (/(?<![\w-])dead(?![\w-])/i.test(String(artifact.unchecked?.sentence ?? "").replace(/\bnot\s+dead\b/gi, ""))) {
    problems.push("unchecked.sentence calls the hosts dead");
  }
  if (artifact.unchecked?.notDead !== true) problems.push("unchecked.notDead is not true");
  if (isCount(hosts) && isCount(artifact.unchecked?.count) && artifact.unchecked.count > hosts) {
    problems.push("unchecked.count is over the census hosts");
  }
  return problems;
}

/**
 * Problems in a surface that prints the funnel: "seller" must not label a non-seller count, and
 * the hosts with no lastCheck must not be called dead.
 *
 * Textual and narrow on purpose: a number is only flagged when it sits beside the word
 * "seller", so other counts on the page are untouched.
 */
export function funnelSurfaceProblems(text, { label = "surface", sellerCount, hosts } = {}) {
  const problems = [];
  const source = String(text ?? "");
  if (source.trim() === "") return [`${label}: empty surface`];
  const plain = source.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

  /**
   * Every "N sellers" phrase: N must be the seller count, and never over the census hosts.
   * A negated phrase ("not 6,594 sellers") is a refusal of that count, not a use of it.
   */
  for (const match of plain.matchAll(/([\d,]+)\s+(?:distinct\s+)?sellers\b/gi)) {
    const before = plain.slice(Math.max(0, match.index - 6), match.index);
    if (/\bnot\s+$/i.test(before)) continue;
    const value = Number(match[1].replace(/,/g, ""));
    for (const problem of sellerCountProblems(value, { hosts, sellerCount })) problems.push(`${label}: "${match[0]}" — ${problem}`);
  }

  /* A host with no lastCheck is unchecked; "dead" beside an unchecked count is the defect. */
  for (const sentence of plain.split(/(?<=[.!?])\s+/)) {
    if (!/\blastcheck\b/i.test(sentence)) continue;
    if (!/\b(?:no|without|missing|never checked|unchecked)\b/i.test(sentence)) continue;
    if (/(?<![\w-])dead(?![\w-])/i.test(sentence) && !/\bnot\s+dead\b/i.test(sentence)) {
      problems.push(`${label}: "${sentence.slice(0, 180)}" calls the lastCheck-less hosts dead`);
    }
  }
  return problems;
}

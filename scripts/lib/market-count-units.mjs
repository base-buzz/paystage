/**
 * Copy guard for the market counts (#1117 / R325).
 *
 * Two rules, both sentence-scoped so a unit in a neighbouring paragraph cannot rescue a bare count:
 *
 *  1. **A count labelled "sellers" must carry one of the four market units** — `host listings`,
 *     `identical-figure groups`, `payee addresses`, `shipping payees`. `1,310 sellers` fails;
 *     `1,310 identical-figure groups` passes. Generic prose ("ranked x402 sellers") and negations
 *     ("These are hosts, not sellers", "not a seller count") are not counts and are left alone.
 *  2. **A percentile (`p50`, `p90`, `p95`, `p99`, `percentile`, `median`) must name its population**
 *     in the same sentence. `p90 is $0.03` fails; `p90 over 4,723 host listings is $0.03` passes.
 *
 * The rules are pure over a string so the test can feed the exact fixtures that matter, and the
 * script applies them to the surfaces that print a market count.
 */

export const MARKET_COUNT_UNITS = Object.freeze([
  "host listings",
  "identical-figure groups",
  "payee addresses",
  "shipping payees",
]);

/** One of the four units, singular or plural, hyphen or space for identical-figure groups. */
export const UNIT_PATTERN =
  /\b(?:host listings?|identical[- ]figure groups?|payee addresses?|shipping payees?)\b/i;

/**
 * A population noun. A percentile beside any of these is shown over a stated population; a bare
 * `p90 is $0.03` has none.
 */
export const POPULATION_PATTERN =
  /\b(?:host listings?|identical[- ]figure groups?|payee addresses?|shipping payees?|priced (?:host )?listings?|priced hosts?|priced providers?|property rows?|properties|rows?|hosts?|hostnames?|payees?|providers?|listings?|groups?|addresses?|sellers?|endpoints?)\b/i;

/** Count-shaped uses of "sellers" — a numeral, an interpolation/JSX expression, or a count label. */
export const SELLER_COUNT_PATTERNS = [
  /(?:~|≈|about\s+|roughly\s+|around\s+)?\b\d[\d,]*(?:\.\d+)?(?:\s+[A-Za-z][A-Za-z-]*){0,4}\s+sellers?\b/gi,
  /\$\{[^}\n]+\}\s+(?:[A-Za-z][A-Za-z-]*\s+){0,3}sellers?\b/gi,
  /[})]\s+(?:[A-Za-z][A-Za-z-]*\s+){0,3}sellers?\b(?![.(])/gi,
  /\bsellers?\s*(?:count)?\s*(?:is|:|=)\s*(?:~|≈|none|[\d$])/gi,
];

const NEGATION_BEFORE = /(?:\bnot|\bnever|\bno|\brather than|\binstead of|\bnot read as|\bnot called|\bnot a)\s+(?:[A-Za-z-]+\s+){0,5}$/i;

const PERCENTILE_PATTERN = /\b(?:p(?:50|90|95|99)|percentiles?|median)\b/gi;

/** Strip comments so a code comment that names p90 or sellers is not treated as published copy. */
export function stripComments(source) {
  const out = [];
  let inBlock = false;
  for (const line of String(source ?? "").split("\n")) {
    const trimmed = line.trim();
    if (inBlock) {
      if (trimmed.includes("*/")) inBlock = false;
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlock = true;
      continue;
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("{/*")) continue;
    out.push(line);
  }
  return out.join("\n");
}

function normalise(text) {
  return String(text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sentence split that keeps decimals (`$0.03`) and URLs intact because the terminator needs whitespace after it. */
export function sentencesOf(text) {
  const clean = normalise(stripComments(text));
  if (clean === "") return [];
  return clean
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function negated(sentence, matchIndex) {
  const before = sentence.slice(Math.max(0, matchIndex - 80), matchIndex);
  return NEGATION_BEFORE.test(before);
}

function lineOf(source, phrase) {
  const needle = String(phrase).replace(/\s+/g, " ").trim().slice(0, 40);
  if (!needle) return 1;
  const lines = String(source ?? "").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].replace(/\s+/g, " ").includes(needle)) return index + 1;
  }
  return 1;
}

/**
 * Every count-shaped `sellers` phrase whose sentence lacks one of the four units.
 * Exported for the guard and for the fixture test.
 */
export function findUnitlessSellerCounts(text, file = "<text>") {
  const violations = [];
  for (const sentence of sentencesOf(text)) {
    if (UNIT_PATTERN.test(sentence)) continue;
    const seen = new Set();
    for (const pattern of SELLER_COUNT_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of sentence.matchAll(pattern)) {
        const phrase = match[0].trim();
        if (seen.has(phrase)) continue;
        if (negated(sentence, match.index ?? 0)) continue;
        seen.add(phrase);
        violations.push({
          rule: "seller-count-without-unit",
          file,
          line: lineOf(text, phrase),
          phrase,
          sentence,
        });
      }
    }
  }
  return violations;
}

/** Every percentile token whose sentence names no population. */
export function findUnpopulatedPercentiles(text, file = "<text>") {
  const violations = [];
  for (const sentence of sentencesOf(text)) {
    if (POPULATION_PATTERN.test(sentence)) continue;
    const seen = new Set();
    PERCENTILE_PATTERN.lastIndex = 0;
    for (const match of sentence.matchAll(PERCENTILE_PATTERN)) {
      const phrase = match[0].trim();
      if (seen.has(phrase)) continue;
      seen.add(phrase);
      violations.push({
        rule: "percentile-without-population",
        file,
        line: lineOf(text, phrase),
        phrase,
        sentence,
      });
    }
  }
  return violations;
}

/** Both rules over one string. */
export function scanText(text, file = "<text>") {
  return [...findUnitlessSellerCounts(text, file), ...findUnpopulatedPercentiles(text, file)];
}

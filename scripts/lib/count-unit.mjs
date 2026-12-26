/**
 * #1304 — the count-unit scanner.
 *
 * A published count names its unit — resource, hostname (host) or payee — in the same sentence
 * as the number. This module holds the pure text rules so the static check and its tests use the
 * same definitions, and a negative fixture can prove the guard trips.
 *
 * The rules are deliberately about the words a reader sees, not about data fields:
 *   1. A sentence carrying a count token must also carry a unit word (resource, hostname, payee,
 *      settlement, wallet, endpoint, …). A bare "there are 51,129" fails.
 *   2. `sellers` may not be used for a resource count (a resource is an advertised endpoint URL,
 *      not a seller). A negated sentence such as "51,129 resources are not 51,129 sellers" is
 *      allowed because it is the correction itself.
 *   3. On the directory, a count that says "hosts" must say "hostnames"; on the market series, a
 *      count that says "providers" must say "hostname" in the same sentence. Both options are
 *      enabled per surface by the check.
 */

/** Words that name a count's unit. Kept broad because the copy counts many things; the defect is a count with none. */
export const UNIT_WORDS = [
  "resource", "resources", "host", "hosts", "hostname", "hostnames", "payee", "payees",
  "provider", "providers", "endpoint", "endpoints", "service", "services", "route", "routes",
  "origin", "origins", "accept", "accepts", "settlement", "settlements", "transfer", "transfers",
  "wallet", "wallets", "buyer", "buyers", "payer", "payers", "address", "addresses",
  "operator", "operators", "record", "records", "item", "items", "row", "rows", "page", "pages",
  "source", "sources", "capture", "captures", "day", "days", "hour", "hours", "minute", "minutes",
  "second", "seconds", "block", "blocks", "chain", "chains", "network", "networks", "call", "calls",
  "byte", "bytes", "status", "statuses", "package", "packages", "tool", "tools", "line", "lines",
  "entry", "entries", "point", "points", "category", "categories", "state", "states",
  "jurisdiction", "jurisdictions", "team", "teams", "request", "requests", "transaction",
  "transactions", "event", "events", "card", "cards", "column", "columns", "country", "countries",
  "list", "lists", "feature", "features", "step", "steps", "word", "words", "character",
  "characters", "place", "places", "release", "releases", "version", "versions", "route",
  "sellers", "seller", "people", "person", "member", "members", "schema", "schemas", "file",
  "files", "field", "fields", "line", "lines", "rule", "rules", "test", "tests", "question",
  "questions", "answer", "answers", "package", "packages", "site", "sites", "domain", "domains",
  "subdomain", "subdomains", "suffix", "suffixes", "wallet", "wallets", "dollar", "dollars",
  "percent", "basis", "points", "chars", "rows", "entries", "labels", "agents", "agent",
  "clients", "client", "calls", "invocations", "invocation", "attempts", "attempt", "decimal", "decimals", "rank", "ranks", "d", "h", "m", "s", "unit", "units",
];
const UNIT_RE = new RegExp(`\\b(?:${[...new Set(UNIT_WORDS)].join("|")})s?\\b`, "i");
const SELLER_RE = /\bsellers?\b/i;
const RESOURCE_RE = /\b(?:resources?|endpoints?|services?|routes?|origins?)\b/i;
const NEGATION_RE = /\b(?:not|never|no|nor|isn't|aren't|without)\b/i;

const ALLOWED_NUMBERS = new Set(["402", "8453", "84532"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAYEE_RE = /\b(?:payees?|wallets?|payers?|addresses)\b/i;

/** True when a sentence carries a count token this guard must see. */
export function countTokens(text) {
  const tokens = [];
  // Interpolations emitted by the source extractor are count placeholders.
  for (const match of text.matchAll(/@N@/g)) tokens.push({ index: match.index, token: "@N@" });
  // Numeric counts, including thousands separators; dates, prices, percentages, decimals, times and chain ids are not counts here.
  for (const match of text.matchAll(/(?<![\w.$#@:/=-])(?:\d{1,3}(?:,\d{3})+|\d{1,7})(?![\w,%:/=-]|\.\d)/g)) {
    const value = match[0].replace(/,/g, "");
    if (ALLOWED_NUMBERS.has(value)) continue;
    if (/^20\d\d$/.test(value)) continue;
    if (DATE_RE.test(text.slice(match.index, match.index + 10))) continue;
    tokens.push({ index: match.index, token: match[0] });
  }
  return tokens.sort((a, b) => a.index - b.index);
}

/** Split copy into sentences without splitting decimals, dates or URLs. */
export function sentencesOf(text) {
  const lines = String(text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  if (lines === "") return [];
  return lines
    .split(/(?<=[.!?])\s+(?=[A-Z“"'(]|$)/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Scan plain copy text. `opts.requireHostnameForHosts` and `opts.requireHostnameForProviders`
 * are enabled by the check on the directory and market-series surfaces.
 */
export function scanCountUnits(text, opts = {}) {
  const {
    file = "<text>",
    line = 1,
    requireHostnameForHosts = false,
    requireHostnameForProviders = false,
    resourceCountValues = null,
  } = opts;
  const violations = [];
  const sentences = sentencesOf(text);
  for (const sentence of sentences) {
    const tokens = countTokens(sentence);
    if (tokens.length === 0) continue;

    if (!UNIT_RE.test(sentence)) {
      violations.push({
        file,
        line,
        rule: "unit",
        phrase: sentence,
        message: "a count names no unit in the same sentence — say resources, hostnames (hosts) or payees",
      });
    }

    const resourceValueInSentence =
      resourceCountValues !== null &&
      tokens.some((entry) => entry.token !== "@N@" && resourceCountValues.has(entry.token.replace(/,/g, "")));
    if (SELLER_RE.test(sentence) && (RESOURCE_RE.test(sentence) || resourceValueInSentence)) {
      // Allow the correction itself when it negates the equivalence ("not 51,129 sellers").
      const sellersIndex = sentence.search(SELLER_RE);
      const before = sentence.slice(Math.max(0, sellersIndex - 32), sellersIndex);
      const allowNegated = NEGATION_RE.test(before) || NEGATION_RE.test(sentence) || (!RESOURCE_RE.test(sentence) && PAYEE_RE.test(sentence));
      if (!allowNegated) {
        violations.push({
          file,
          line,
          rule: "sellers-resource",
          phrase: sentence,
          message: '"sellers" is not used for a resource count — resources, hostnames and payees are three different units',
        });
      }
    }

    if (requireHostnameForHosts && /\bhost\b|\bhosts\b/i.test(sentence) && !/\bhostnames?\b/i.test(sentence)) {
      violations.push({
        file,
        line,
        rule: "directory-hostnames",
        phrase: sentence,
        message: 'the directory count must say "hostnames", not "hosts"',
      });
    }

    if (requireHostnameForProviders && /\bproviders?\b/i.test(sentence) && !/\bhostnames?\b/i.test(sentence)) {
      violations.push({
        file,
        line,
        rule: "market-hostnames",
        phrase: sentence,
        message: 'the market series count must say "hostname"/"hostnames" in the same sentence as "providers"',
      });
    }
  }
  return violations;
}

/** A compact diagnostic string for a violation. */
export function formatViolation(violation) {
  return `${violation.file}:${violation.line} [${violation.rule}] ${violation.message} — "${violation.phrase.slice(0, 180)}"`;
}

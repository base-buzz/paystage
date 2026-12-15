/**
 * The stock/equity/RWA slice of each observatory capture (#1274).
 *
 * R387 measured the slice once on the 2026-12-13 capture and reported it as a level. Rule 48 asked for the
 * dated series instead, so the same count is re-derived from every stored capture and written one line per
 * capture day.
 *
 * ## The query, quoted from R387 (rule 47)
 *
 *   "From the 2026-12-13 capture (5,635 providers), searching host and name for
 *    `stock|equity|rwa|tokenized|shares`: 16 sellers · 0.28% of providers · 798 transfers7d ·
 *    106 payers7d · $47.80 income7d"
 *   — docs/research/r387-x402-settlement-for-tokenized-equities-verified-against-our-own-census.md
 *
 * A literal substring search over `host` and `name` does **not** reproduce those four figures on the stored
 * 2026-12-13 snapshot: it matches 70 rows and $206.36, because `cyberwarex`, `hackerwalablog` and `smarterway`
 * contain `rwa` across a word boundary and shared-address hosts repeat. Matching the keywords as whole tokens
 * of `host` or `name` — with the plural forms `stocks` and `equities` — reproduces R387 exactly:
 * **16 sellers / 798 transfers7d / 106 payers7d / $47.796 income7d ($47.80)**. That is the query this module
 * implements, so the baseline line is the R387 number rather than a second, incompatible count.
 *
 * `sellers` is the count of matched provider rows, to match R387's "16 sellers": the matched rows include
 * aliases that share a payout address and four zero-transfer rows. It is not a de-duplicated payee count.
 */

/** The exact query R387 printed; kept verbatim so the line can be traced back to it. */
export const SLICE_QUERY = "stock|equity|rwa|tokenized|shares";

/**
 * Whole-token forms of the R387 query. `stock`/`stocks` and `equity`/`equities` cover the plural names the
 * capture actually uses (`nojunk-stocks`, `navigator-stocks`, `ST0x Tokenized Equities`); the other forms stay
 * exactly as R387 wrote them. Tokens are split on non-alphanumerics, so `x402stock`, `stockgenius`,
 * `stockql`, `cyberwarex`, `hackerwalablog` and `smarterway` are not matches.
 */
export const SLICE_TOKENS = new Set([
  "stock",
  "stocks",
  "equity",
  "equities",
  "rwa",
  "tokenized",
  "shares",
]);

export const SLICE_SCHEMA = "paystage-market-slice/v1";

/** Lower-cased alphanumeric tokens of a host or display name. */
export function tokensOf(value) {
  return String(value ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True when a capture row's host or display name carries one of the query tokens. */
export function matchesSlice(row) {
  return [...tokensOf(row?.host), ...tokensOf(row?.name)].some((token) => SLICE_TOKENS.has(token));
}

const num = (value) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Round a dollar figure to the cent, the precision R387 published ($47.80). */
export const roundUsd = (value) => Math.round(num(value) * 100) / 100;

/**
 * Derive one dated slice line from a capture's provider rows.
 *
 * Every value is summed from the matched rows; nothing is copied from R387 except the query and the
 * baseline that re-derives from the stored snapshot.
 */
export function deriveSlice(capture, meta = {}) {
  if (!Array.isArray(capture)) throw new Error("market-slice: capture is not an array of provider rows");
  if (typeof meta.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(meta.at)) {
    throw new Error("market-slice: capture has no usable UTC date");
  }
  const matched = capture.filter(matchesSlice);
  const providers = capture.length;
  const sellers = matched.length;
  const transfers7d = Math.round(matched.reduce((sum, row) => sum + num(row?.transfers7d), 0));
  const payers7d = Math.round(matched.reduce((sum, row) => sum + num(row?.payers7d), 0));
  const income7dUsd = roundUsd(matched.reduce((sum, row) => sum + num(row?.income7dUsd), 0));
  const shareOfProviders = providers === 0 ? null : sellers / providers;
  const summary =
    `${sellers} sellers / $${income7dUsd.toFixed(2)} / ${transfers7d} transfers7d / ${payers7d} payers7d`;

  return {
    schema: SLICE_SCHEMA,
    at: meta.at,
    window: meta.window ?? "7 days",
    providers,
    sellers,
    shareOfProviders,
    transfers7d,
    payers7d,
    income7dUsd,
    summary,
    query: SLICE_QUERY,
    match: "whole token in host or name (stocks/equities included)",
    snapshot: meta.snapshot ?? null,
    snapshotSha256: meta.snapshotSha256 ?? null,
  };
}

/** Validate one slice line. Returns human-readable problems; an empty list means publishable. */
export function rowProblems(row) {
  const problems = [];
  if (row === null || typeof row !== "object") return ["the row is not an object"];
  if (row.schema !== SLICE_SCHEMA) problems.push(`schema is ${JSON.stringify(row.schema)}, expected ${SLICE_SCHEMA}`);
  if (typeof row.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.at)) problems.push("the row has no usable UTC date");
  for (const field of ["providers", "sellers", "transfers7d", "payers7d"]) {
    if (!Number.isInteger(row[field]) || row[field] < 0) problems.push(`\`${field}\` is not a non-negative integer`);
  }
  if (Number.isInteger(row.providers) && row.providers <= 0) problems.push("`providers` is not a positive count");
  if (Number.isInteger(row.sellers) && Number.isInteger(row.providers) && row.sellers > row.providers) {
    problems.push("`sellers` exceeds `providers`");
  }
  if (!Number.isFinite(row.income7dUsd) || row.income7dUsd < 0) problems.push("`income7dUsd` is not a non-negative number");
  if (typeof row.shareOfProviders !== "number" || !Number.isFinite(row.shareOfProviders) || row.shareOfProviders < 0 || row.shareOfProviders > 1) {
    problems.push("`shareOfProviders` is not a share in [0,1]");
  } else if (Number.isInteger(row.sellers) && Number.isInteger(row.providers) && row.providers > 0) {
    if (Math.abs(row.shareOfProviders - row.sellers / row.providers) > 1e-12) {
      problems.push("`shareOfProviders` does not equal sellers / providers");
    }
  }
  if (row.query !== SLICE_QUERY) problems.push(`query is ${JSON.stringify(row.query)}, expected ${JSON.stringify(SLICE_QUERY)}`);
  if (typeof row.snapshot !== "string" || !/^docs\/state\/market-snapshots\/\d{4}-\d{2}-\d{2}-[0-9a-f]{16}\.json(?:\.gz)?$/.test(row.snapshot)) {
    problems.push("`snapshot` is not a market-snapshots capture path");
  }
  if (typeof row.snapshotSha256 !== "string" || !/^[0-9a-f]{16}$/.test(row.snapshotSha256)) {
    problems.push("`snapshotSha256` is not a 16-hex digest");
  }
  return problems;
}

const direction = (first, last, epsilon = 0) => {
  if (!Number.isFinite(first) || !Number.isFinite(last)) return "unknown";
  const delta = last - first;
  if (Math.abs(delta) <= epsilon) return "flat";
  return delta > 0 ? "growing" : "shrinking";
};

/**
 * The trend a reader needs to avoid treating the latest level as a verdict (rule 48).
 *
 * `first` and `last` are the first and last dated captures in the series, and each metric carries its delta
 * and a plain direction (`growing`, `shrinking` or `flat`). Income compares to the cent; counts compare exactly.
 */
export function summarizeTrend(rows) {
  const ordered = [...rows].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (ordered.length === 0) return null;
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const series = (field, epsilon = 0) => ({
    first: first[field],
    last: last[field],
    delta: field === "income7dUsd" ? roundUsd(last[field] - first[field]) : last[field] - first[field],
    direction: direction(first[field], last[field], epsilon),
  });
  return {
    from: first.at,
    to: last.at,
    captures: ordered.length,
    sellers: series("sellers"),
    shareOfProviders: series("shareOfProviders", 1e-9),
    transfers7d: series("transfers7d"),
    payers7d: series("payers7d"),
    income7dUsd: series("income7dUsd", 0.005),
  };
}

/**
 * Income validity: a resource that says it cannot be paid is not a seller, and income that no transfer can
 * explain is flagged rather than summed (#810 / R147, R148).
 *
 * R147's evidence: `api.cleave.fi` publishes a 402 whose own body says *"this is an example offer and can't be
 * paid"* and an `accepts[]` entry whose `payTo` is the zero address. The observatory nevertheless attributes
 * `income7dUsd: 1,230,373,513.98` to it — three orders of magnitude above the rest of the market. R13's
 * 100×-median outlier rule happened to catch this one, but that rule is a statistical accident: it would miss an
 * unpayable host with a plausible figure, and it says nothing about a host that declares itself a template while
 * carrying a real address.
 *
 * So this module adds a **validity rule beside the outlier rule**, computed in the aggregation:
 *
 *   1. a resource is excluded from every income total when its challenge body declares itself an example,
 *      template, demo or unpayable, or when its advertised `payTo` is the zero address;
 *   2. the exclusion is **counted and named**, never silent — each host keeps its reason and its income;
 *   3. every host's income/transfer ratio is computed and any host above the **99th percentile of the payable
 *      distribution** is **flagged and kept visible**. The ceiling is derived from the data, not picked.
 *
 * The percentile is a screening threshold, not a verdict. A legitimate $20 call on a single transfer sits above a
 * p99 of ~$5, and it is supposed to be flagged: the flag says "look at this host", not "this host is fake".
 */

/** The zero EVM address, in any case. It is the address a resource writes when it has no payee. */
export const ZERO_ADDRESS = /^0x0{40}$/;

/** The quantile the income-per-transfer ceiling uses. 99 is the row's example and is computed, never chosen by feel. */
export const CEILING_QUANTILE = 0.99;

/**
 * The phrases that make a body a **declaration**, not an incidental use of the word.
 *
 * Matching the bare word `example` would fail every real x402 challenge: the bazaar extension carries an
 * `output.example` object on ordinary offers, and a generic scan would exclude the whole market. These patterns
 * only match an offer that calls itself one.
 */
export const DECLARATION_PATTERNS = [
  [/\bthis is an example (?:offer|resource|endpoint)s?\b/i, "declares_example"],
  [/\bexample (?:offer|resource|endpoint)s?\b/i, "declares_example"],
  [/\bthis is (?:a|an) (?:template|demo)\b/i, "declares_template"],
  [/\b(?:template|demo) (?:offer|resource|endpoint)s?\b/i, "declares_template"],
  [/\bcan(?:no|')?t be paid\b/i, "declares_unpayable"],
  [/\bcannot be paid\b/i, "declares_unpayable"],
  [/\bnot payable\b/i, "declares_unpayable"],
  [/\bunpayable\b/i, "declares_unpayable"],
];

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

const num = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

const round2 = (value) => Math.round(value * 100) / 100;

const round4 = (value) => Math.round(value * 10000) / 10000;

/** True for the zero `payTo` in either the primary field or the advertised list. */
export function isZeroAddress(value) {
  return typeof value === "string" && ZERO_ADDRESS.test(value.trim());
}

function hasZeroAddress({ payTo, payToAll } = {}) {
  if (isZeroAddress(payTo)) return true;
  return Array.isArray(payToAll) && payToAll.some((value) => isZeroAddress(value));
}

/**
 * The strings in a challenge that can carry a declaration.
 *
 * Only declaration-bearing fields are read: the top-level `error`/`message`, the resource description, and each
 * `accepts[]` entry's `extra.exampleNote` / `extra.notice` / `extra.description`. The bazaar `output.example`
 * object is deliberately **not** walked — that is a response sample, present on ordinary offers.
 */
export function declarationStrings(body) {
  const text = String(body ?? "");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [text];
  }
  const out = [];
  const push = (value) => {
    if (typeof value === "string" && value.trim() !== "") out.push(value);
  };
  push(parsed?.error);
  push(parsed?.message);
  push(parsed?.description);
  push(parsed?.resource?.description);
  if (parsed?.example === true) out.push("declares itself an example");
  for (const accept of Array.isArray(parsed?.accepts) ? parsed.accepts : []) {
    const extra = accept?.extra ?? {};
    if (extra?.example === true) out.push("declares itself an example");
    push(extra?.exampleNote);
    push(extra?.notice);
    push(extra?.description);
  }
  return out;
}

/**
 * The reasons a challenge declares itself unpayable, or an empty array.
 *
 * Returns the reasons in a stable order so a published reason string does not move between runs.
 */
export function declarationReasons(body) {
  const found = new Set();
  for (const text of declarationStrings(body)) {
    for (const [pattern, reason] of DECLARATION_PATTERNS) {
      if (pattern.test(text)) found.add(reason);
    }
  }
  return [...found].sort();
}

/**
 * Classify one host. `declaration` is the captured body (or `null`); `sweep` is the payee-sweep row.
 *
 * The zero address is checked first so an example that also publishes the zero address records both facts: the
 * row must be able to say the host is a template **and** that it had no payee.
 */
export function classifyResource({ payTo, payToAll, declaration } = {}) {
  const reasons = new Set();
  if (hasZeroAddress({ payTo, payToAll })) reasons.add("zero_payTo");
  for (const reason of declarationReasons(declaration)) reasons.add(reason);
  return [...reasons].sort();
}

/** Nearest-rank percentile: the value at the ceiling is a data point, not an interpolation. */
export function nearestRank(sortedValues, quantile = CEILING_QUANTILE) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  const index = Math.max(0, Math.min(sortedValues.length - 1, Math.ceil(quantile * sortedValues.length) - 1));
  return sortedValues[index];
}

/** The reason the ceiling is what it is. Rendered beside the figure and printed by the check. */
export function ceilingRule(quantile = CEILING_QUANTILE) {
  return (
    `The ceiling is the ${(quantile * 100).toFixed(0)}th percentile of income per transfer across payable hosts ` +
    `with at least one transfer and positive income, nearest-rank (a value a host actually reports, never an ` +
    `interpolation). A host above it is flagged and kept visible: the percentile is a screening threshold, not a ` +
    `verdict, and a legitimate high-price call can sit above it.`
  );
}

/**
 * The published exclusion is only as complete as the declaration capture. This sentence says so, because a
 * count without its population is a claim.
 */
export function exclusionCoverage(declarations, excludedDeclarationCount) {
  const captured = Array.isArray(declarations?.entries) ? declarations.entries.length : 0;
  if (captured === 0) return "No challenge body was captured, so the declaration half of the rule could not run; the zero-address half still did.";
  return (
    `The declaration half ran over ${captured.toLocaleString("en-US")} captured challenge bodies ` +
    `(${excludedDeclarationCount} of them declaring an example, template, demo or unpayable term); a host whose body ` +
    `was not captured is still covered by the zero-address half only.`
  );
}

/**
 * Derive the validity block from the committed per-host capture, the committed challenge bodies and the payee
 * sweep. Nothing here reads the network.
 */
export function deriveIncomeValidity({
  providers,
  declarations,
  sweepRows,
  quantile = CEILING_QUANTILE,
  provenanceExtras = {},
} = {}) {
  if (!Array.isArray(providers) || providers.length === 0) throw new Error("income-validity: no provider rows");
  if (!Array.isArray(sweepRows)) throw new Error("income-validity: no sweep rows");
  const declarationByHost = new Map(
    (Array.isArray(declarations?.entries) ? declarations.entries : [])
      .filter((entry) => typeof entry?.host === "string" && typeof entry?.body === "string")
      .map((entry) => [entry.host.trim().toLowerCase(), entry.body]),
  );
  const sweepByHost = new Map(
    sweepRows.filter((row) => typeof row?.host === "string").map((row) => [row.host.trim().toLowerCase(), row]),
  );

  const excluded = [];
  const payable = [];
  let naiveUsd = 0;
  for (const provider of providers) {
    const host = String(provider?.host ?? "").trim().toLowerCase();
    if (host === "") continue;
    const incomeUsd = num(provider.income7dUsd);
    const transfers7d = Math.round(num(provider.transfers7d));
    naiveUsd += incomeUsd;
    const sweep = sweepByHost.get(host) ?? null;
    const reasons = classifyResource({
      payTo: sweep?.payTo,
      payToAll: sweep?.payToAll,
      declaration: declarationByHost.get(host) ?? null,
    });
    const row = { host, income7dUsd: incomeUsd, transfers7d };
    if (reasons.length > 0) {
      excluded.push({ ...row, reasons });
    } else {
      payable.push(row);
    }
  }

  const excludedUsd = excluded.reduce((sum, row) => sum + row.income7dUsd, 0);
  const countedUsd = payable.reduce((sum, row) => sum + row.income7dUsd, 0);
  /** The same exclusion, expressed on the transfer side, so a reader can see it is not only the dollar total that moved. */
  const transfersNaive = [...excluded, ...payable].reduce((sum, row) => sum + row.transfers7d, 0);
  const excludedTransfers = excluded.reduce((sum, row) => sum + row.transfers7d, 0);
  if (naiveUsd <= 0) throw new Error("income-validity: the capture has no income");

  /**
   * A ratio needs both sides. A host with zero transfers has no per-transfer figure; it is not silently treated
   * as infinitely mis-attributed, because a zero-transfer row has no transfer to divide by. It is counted in the
   * total and named in `withoutRatio` so the exclusion from the ceiling population is visible.
   */
  const ratios = [];
  let withoutRatioCount = 0;
  const withoutRatioReasons = { no_transfer: 0, no_positive_income: 0 };
  for (const row of payable) {
    if (row.transfers7d <= 0 || row.income7dUsd <= 0) {
      withoutRatioCount += 1;
      if (row.transfers7d <= 0) withoutRatioReasons.no_transfer += 1;
      else withoutRatioReasons.no_positive_income += 1;
      continue;
    }
    ratios.push({ ...row, perTransferUsd: row.income7dUsd / row.transfers7d });
  }
  ratios.sort((a, b) => a.perTransferUsd - b.perTransferUsd || a.host.localeCompare(b.host));
  const ceilingUsd = nearestRank(
    ratios.map((row) => row.perTransferUsd),
    quantile,
  );
  const flagged = ratios
    .filter((row) => row.perTransferUsd > ceilingUsd)
    .map((row) => ({
      host: row.host,
      transfers7d: row.transfers7d,
      income7dUsd: round2(row.income7dUsd),
      perTransferUsd: round2(row.perTransferUsd),
      multipleOfCeiling: round2(row.perTransferUsd / ceilingUsd),
    }))
    .sort((a, b) => b.perTransferUsd - a.perTransferUsd || a.host.localeCompare(b.host));

  const declarationCount = excluded.filter((row) => row.reasons.some((reason) => reason.startsWith("declares_"))).length;
  const zeroPayToCount = excluded.filter((row) => row.reasons.includes("zero_payTo")).length;
  const excludedNamed = excluded
    .map((row) => ({
      host: row.host,
      income7dUsd: round2(row.income7dUsd),
      transfers7d: row.transfers7d,
      reasons: row.reasons,
    }))
    .sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host));

  const provenance =
    `Income from payable 402 challenges only; ${excluded.length} example/template or zero-payTo ` +
    `${excluded.length === 1 ? "entry" : "entries"} excluded ($${round2(excludedUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}), ` +
    `${declarationCount} declaring itself an example, template, demo or unpayable; ` +
    `${flagged.length} ${flagged.length === 1 ? "host" : "hosts"} above the $${ceilingUsd.toFixed(2)} ` +
    `${(quantile * 100).toFixed(0)}th-percentile income-per-transfer ceiling are flagged.` +
    (provenanceExtras.volumeIndex
      ? " Income is the observatory's relative index, not settled value (R169)."
      : "");

  return {
    rule:
      "A resource whose 402 challenge declares itself an example, template, demo or unpayable, or whose payTo is " +
      "the zero address, is not a seller: it is excluded from every income and transfer total and named here with " +
      "its amount. The outlier rule remains as a second cut.",
    quantile,
    capturedDeclarations: Array.isArray(declarations?.entries) ? declarations.entries.length : 0,
    coverage: exclusionCoverage(declarations, declarationCount),
    excludedCount: excluded.length,
    declarationCount,
    zeroPayToCount,
    excludedUsd: round2(excludedUsd),
    countedUsd: round2(countedUsd),
    naiveUsd: round2(naiveUsd),
    excludedTransfers,
    countedTransfers: transfersNaive - excludedTransfers,
    naiveTransfers: transfersNaive,
    excluded: excludedNamed,
    ceiling: {
      quantile,
      valueUsd: round2(ceilingUsd),
      population: ratios.length,
      rule: ceilingRule(quantile),
    },
    flaggedCount: flagged.length,
    flagged,
    /** The ceiling population excludes these rows rather than pretending their ratio is infinite; the count keeps that visible. */
    withoutRatioCount,
    withoutRatioReasons,
    provenance,
  };
}

/** The reasons, written for a human, in one stable phrase. */
export function reasonSentence(reasons) {
  const named = {
    zero_payTo: "publishes the zero payTo",
    declares_example: "declares itself an example",
    declares_template: "declares itself a template",
    declares_demo: "declares itself a demo",
    declares_unpayable: "declares itself unpayable",
  };
  const labels = [...new Set(reasons.map((reason) => named[reason] ?? reason))];
  if (labels.length === 0) return "no exclusion reason";
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

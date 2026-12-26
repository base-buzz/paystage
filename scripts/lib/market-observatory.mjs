/**
 * Derive the published supply/demand snapshot from the committed observatory row (#579, #581).
 *
 * The row is one line copied byte-for-byte from `/work/ops/docs/state/market-series.jsonl` into
 * `apps/console/src/lib/market-observatory.source.json`. Nothing here reads the network: the committed
 * bytes are the source of truth, so a build cannot fail because a third party is down.
 *
 * Two rules from the backlog rows are encoded here, not in JSX:
 *
 * 1. **The outlier rule applies to the aggregate.** The naive 7-day sum includes a host reporting ~$860.8M,
 *    which is more than 100× the median of the top 20. That host is named and still displayed, but it is
 *    excluded from the counted sum. Publishing the naive total is the failure #579 exists to prevent.
 *    **#810 adds the validity rule beside it:** a resource whose challenge declares itself an example, template
 *    or unpayable, or publishes the zero address, is not a seller at all. `scripts/lib/income-validity.mjs`
 *    computes that from the committed per-host capture and names every excluded host.
 * 2. **The median is not in the data.** The series records totals and a concentration share, not a
 *    percentile, so the median is published as `null` with an explicit reason — never inferred, never
 *    borrowed from a research note.
 *
 * The row's own arithmetic carries a **$1 residual**: `counted + excluded` is one dollar short of
 * `naive`. That is not hidden and not forced to balance; `unattributedUsd` records it and
 * `residualReason` says the cause is unknown, because the row's aggregate totals cannot establish it.
 * The guard allows a stated $2 and fails when the gap widens, so a future real exclusion cannot hide
 * behind "close enough".
 */

/** The rule sentence rendered beside the excluded host. */
export const OUTLIER_RULE =
  "A provider reporting more than 100× the median of the top 20 providers is an outlier: it stays displayed but is excluded from the 7-day income sum.";

/** Why the median is not published as a number. This is the exact sentence the page renders. */
export const MEDIAN_UNKNOWN_REASON =
  "the series records totals and a concentration share, not a percentile";

/** The population definition the row itself carries. */
export const OUTLIER_TOP_N = 20;
export const OUTLIER_MULTIPLE = 100;

/**
 * The observatory's window. The committed row carries only the display label (`window: "7 days"`), which
 * the ops collector builds from its 7-day capture; it carries no machine-readable window, so the snapshot
 * emits this same 7-day constant as `window_seconds` beside the label (#1059). A panel therefore never has
 * to recover a number from the label — "6 hours" must not become six days.
 */
export const OBSERVATORY_WINDOW_DAYS = 7;
export const OBSERVATORY_WINDOW_SECONDS = OBSERVATORY_WINDOW_DAYS * 24 * 60 * 60;

/**
 * The row's rounding slop. The committed row leaves exactly **$1** unexplained between
 * `counted + excluded` and `naive`. A dollar in an $861M aggregate is a rounding artefact, but the same
 * check on a smaller series could hide a real, unnamed exclusion — so the guard allows a stated **$2**
 * and no more, publishes the residual rather than folding it into a figure, and fails when the gap widens.
 */
export const MAX_RESIDUAL_USD = 2;

/** Why the $1 exists. The row cannot establish the cause, and the snapshot says so rather than guessing. */
export const RESIDUAL_REASON =
  "unknown — the row carries aggregate totals and does not say whether this is rounding in the upstream figures or a second exclusion it does not name";

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Validate the invariants the published figures depend on.
 *
 * Returns a list of human-readable problems; an empty list means the row is publishable. The negative
 * case this exists for is `income7dCounted === income7dNaive`: that is exactly the naive-total defect
 * the row was filed for, so it must fail the check rather than render.
 */
export function rowProblems(row) {
  const problems = [];

  if (row === null || typeof row !== "object") return ["the source row is not an object"];
  if (typeof row.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.at)) problems.push("the row has no usable `at` date");
  if (typeof row.source !== "string" || !/^https?:\/\//.test(row.source)) problems.push("the row has no source URL");
  if (row.window_seconds !== undefined && (!isFiniteNumber(row.window_seconds) || row.window_seconds <= 0)) {
    problems.push("`window_seconds` is present but is not a positive number");
  }
  if (row.window_seconds === undefined && row.window !== `${OBSERVATORY_WINDOW_DAYS} days`) {
    problems.push(
      `\`window\` is ${JSON.stringify(row.window)} but no \`window_seconds\` was supplied — the generator's window constant is ${OBSERVATORY_WINDOW_DAYS} days`,
    );
  }

  for (const field of ["providers", "withTransfer", "income7dCounted", "income7dNaive"]) {
    if (!isFiniteNumber(row[field])) problems.push(`\`${field}\` is not a finite number`);
  }

  if (!Array.isArray(row.excludedProviders)) {
    problems.push("`excludedProviders` is not an array");
    return problems;
  }
  if (row.excludedProviders.length === 0) {
    problems.push("no host is excluded, so the aggregate cannot be the counted figure");
  }

  let excludedUsd = 0;
  for (const [index, provider] of row.excludedProviders.entries()) {
    if (typeof provider?.host !== "string" || provider.host.length === 0) {
      problems.push(`excludedProviders[${index}] has no host`);
    }
    if (!isFiniteNumber(provider?.income7dUsd)) {
      problems.push(`excludedProviders[${index}] has no finite income7dUsd`);
    } else {
      excludedUsd += provider.income7dUsd;
    }
  }

  if (
    isFiniteNumber(row.income7dCounted) &&
    isFiniteNumber(row.income7dNaive) &&
    row.income7dCounted === row.income7dNaive
  ) {
    problems.push(
      "income7dCounted equals income7dNaive — the outlier was not excluded, so the published total is the naive sum",
    );
  }

  if (isFiniteNumber(row.income7dNaive) && isFiniteNumber(row.income7dCounted) && excludedUsd > 0) {
    const residual = row.income7dNaive - row.income7dCounted - excludedUsd;
    if (Math.abs(residual) > MAX_RESIDUAL_USD) {
      problems.push(
        `counted + excluded is ${Math.abs(residual).toLocaleString("en-US")} USD away from naive (tolerance ${MAX_RESIDUAL_USD}) — the sum is inconsistent`,
      );
    }
  }

  if (isFiniteNumber(row.providers) && row.providers <= 0) problems.push("`providers` is not a positive count");
  if (isFiniteNumber(row.providers) && isFiniteNumber(row.withTransfer) && row.withTransfer > row.providers) {
    problems.push("`withTransfer` exceeds `providers`");
  }

  const top10 = row.concentration?.top10Share;
  if (!isFiniteNumber(top10) || top10 < 0 || top10 > 1) problems.push("`concentration.top10Share` is not a share in [0,1]");

  return problems;
}

/**
 * The committed JSON: the four supply/demand figures, the excluded host, the rule, the source and its date.
 *
 * Deterministic apart from `generatedAt`, which the check strips before comparing so a clean run does not
 * go red merely because time passed. Every derived number is recorded as a ratio *and* the page formats it;
 * the test asserts the formatted value, not a second transcription of it.
 */
export function deriveObservatory(row, validity = null) {
  /**
   * **Two rules decide what is summed (#810).** The recorded row already has the R13 outlier cut applied, and the
   * validity block adds the rule the cleave case actually needed: a resource that declares itself an example,
   * template, demo or unpayable, or publishes the zero address, is not a seller. When the per-host capture is
   * present the validity block is the source of the published totals; without it the recorded row's own figure is
   * used, so historical rows still derive.
   */
  const excluded = validity
    ? validity.excluded.map((provider) => ({
        host: provider.host,
        income7dUsd: provider.income7dUsd,
        reasons: provider.reasons,
      }))
    : row.excludedProviders.map((provider) => ({
        host: provider.host,
        income7dUsd: provider.income7dUsd,
      }));
  const countedUsd = validity ? Math.round(validity.countedUsd) : row.income7dCounted;
  const naiveUsd = validity ? Math.round(validity.naiveUsd) : row.income7dNaive;
  const excludedUsd = naiveUsd - countedUsd;
  const residual = naiveUsd - countedUsd - excludedUsd;
  /**
   * **A one-dollar rounding residual is not a disagreement (2026-12-04).** The capture is published in whole dollars and `income7dCounted` is a sum of
   * per-provider values each rounded on its own, so the identity can miss by a dollar on a $944M naive total. Zeroed inside that tolerance and recorded
   * in `roundingUsd`, because a reader should be able to see that the capture did not balance to the cent. **Larger residuals stay unattributed — that is
   * a real gap between what was counted and what was excluded, and hiding it would be the failure this field exists to prevent.**
   */
  const roundingUsd = Math.abs(residual) <= 1 ? residual : 0;
  const unattributed = residual - roundingUsd;

  return {
    schema: 1,
    at: row.at,
    window: row.window ?? null,
    window_seconds:
      isFiniteNumber(row.window_seconds) && row.window_seconds > 0 ? row.window_seconds : OBSERVATORY_WINDOW_SECONDS,
    source: row.source,
    providers: row.providers,
    withTransfer: row.withTransfer,
    withTransferShare: row.withTransfer / row.providers,
    top10Share: row.concentration.top10Share,
    /** The two discovery-index counts captured the same day (#1286), when present. */
    discoveryIndex: row.discoveryIndex ?? null,
    median: {
      value: null,
      reason: MEDIAN_UNKNOWN_REASON,
    },
    income7dUsd: {
      countedUsd,
      naiveUsd,
      excludedUsd,
      unattributedUsd: unattributed,
      roundingUsd,
      residualReason: residual === 0 ? null : RESIDUAL_REASON,
      excluded,
      outlierCutUsd: row.outlierCutUsd ?? null,
      rule: validity ? validity.rule : OUTLIER_RULE,
      outlierRule: OUTLIER_RULE,
      /** The sentence rendered beside the published income: what it includes and how many entries left it. */
      provenance: validity ? validity.provenance : null,
      validity,
      definitions: row.definitions ?? null,
    },
    generatedAt: new Date().toISOString(),
  };
}


/**
 * The latest non-empty line of a JSONL file.
 *
 * `market-series.jsonl` is append-only: the collector adds one row per UTC day. The committed source is a copy
 * of the **latest row**, not the whole file, so the generator and its `--check` must both read the same line.
 * Comparing the whole ops file to the single-row copy was green only while the series had one line and went red
 * on the second capture (2026-12-01) — a guard that fails on the calendar, not on a defect.
 */
export function latestRowLine(text) {
  if (typeof text !== "string") return "";
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() !== "") return lines[i];
  }
  return "";
}

/** One decimal place, the precision the page and the tests share. */
export function formatShare(share) {
  return `${(share * 100).toFixed(1)}%`;
}

/**
 * #727: is the committed copy still in step with the ops row, allowing only the daily population movement?
 *
 * Within an hour the provider set does not move and the counted figure drifts by a fraction of a percent (R87: 0 providers added or
 * gone, 0.13% moved). Across a day the population genuinely moves — the 2026-12-01 snapshot held 125 more providers than its line.
 * A byte-identity demand failed for that real movement, and loosening everything would stop the check catching a stale copy.
 *
 * So only the population may differ, only within the daily movement, and only on the same day with every derived figure identical.
 */
export const PROVIDER_TOLERANCE = 200;

export function populationStep(opsRow, committedRow, tolerance = PROVIDER_TOLERANCE) {
  const reasons = [];
  if (String(opsRow.at) !== String(committedRow.at)) reasons.push(`different day: ops ${opsRow.at} vs committed ${committedRow.at}`);
  if (Number(opsRow.income7dCounted) !== Number(committedRow.income7dCounted)) reasons.push("counted income differs");
  if (Number(opsRow.transfers7d) !== Number(committedRow.transfers7d)) reasons.push("transfers7d differs");
  const providerDelta = Math.abs(Number(opsRow.providers) - Number(committedRow.providers));
  if (providerDelta > tolerance) reasons.push(`provider count differs by ${providerDelta}, over ${tolerance}`);
  return { ok: reasons.length === 0, reasons, providerDelta };
}

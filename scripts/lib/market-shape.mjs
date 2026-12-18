/**
 * Pure derivation of the market's shape curve (#1178): how many sellers earn above a fixed set of
 * weekly income thresholds.
 *
 * The input is the observatory capture (one row per provider, `income7dUsd` as the source's trailing
 * 7-day income) plus the market-series row for the same capture day, which names the excluded
 * outlier(s). The output counts **host listings** at or above each threshold, excluding the named
 * outlier from both the numerator and the population.
 *
 * Why a fixed threshold set: the bet is that the market grows a long tail. A median or a top-1%
 * share hides whether the tail is filling in; the count above $0.14, $1, $10, $100 and $1,000 per
 * week shows the shape directly. The thresholds are data here, not copy: every row carries the five
 * values and their counts, so a later reader can re-derive the curve from the stored capture.
 *
 * This module never reads the network or the clock. A missing snapshot, a hash mismatch or a thin
 * exclusion list is an error rather than a silent zero.
 */

import { isoWeek, round6 } from "./market-chain-split.mjs";

/** The five thresholds (USD per 7-day window), in ascending order. */
export const THRESHOLDS = [0.14, 1, 10, 100, 1000];

export const SCHEMA = "paystage-market-shape/v1";

/** Human USD label for a threshold, without a trailing `.00` for whole dollars. */
export function thresholdLabelUsd(value) {
  if (value < 1) return `$${Number(value).toFixed(2)}`;
  return `$${Number(value).toLocaleString("en-US")}`;
}

/**
 * Derive one shape row.
 *
 * `capture` is the parsed observatory array; `marketRow` is the market-series line for the same day;
 * `captureMeta` names the committed snapshot and its verified hash. Income that is not a finite number
 * is counted in the population as unknown and never crosses a threshold.
 */
export function deriveShapeRow({ capture, marketRow, captureMeta }) {
  if (!Array.isArray(capture)) throw new Error("capture is not an array");
  if (!marketRow || typeof marketRow !== "object") throw new Error("market row is missing");
  if (!captureMeta || typeof captureMeta.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(captureMeta.at)) {
    throw new Error("capture date is missing");
  }
  if (typeof captureMeta.file !== "string" || !captureMeta.file.startsWith("docs/state/market-snapshots/")) {
    throw new Error("capture file is not a market-snapshots path");
  }
  if (!/^[0-9a-f]{16}$/.test(String(captureMeta.sha256))) {
    throw new Error("capture hash is missing");
  }
  if (Number(captureMeta.rows) !== capture.length) {
    throw new Error(`capture rows ${capture.length} do not match the snapshot's recorded ${captureMeta.rows}`);
  }

  const excludedProviders = Array.isArray(marketRow.excludedProviders) ? marketRow.excludedProviders : [];
  const excludedHosts = new Set(
    excludedProviders.filter((provider) => provider && typeof provider.host === "string").map((provider) => provider.host),
  );
  if (excludedHosts.size === 0) {
    throw new Error("the market-series row names no excluded outlier — refusing to count a population whose outlier cut is unstated");
  }

  const excluded = [];
  for (const provider of excludedProviders) {
    if (!provider || typeof provider.host !== "string") throw new Error("an excluded provider has no host");
    const income = Number(provider.income7dUsd);
    if (!Number.isFinite(income)) throw new Error(`excluded provider ${provider.host} has no finite income7dUsd`);
    excluded.push({
      host: provider.host,
      income7dUsd: income,
      reason: "named in the market-series row's excludedProviders (the outlier cut)",
    });
  }

  const hostSet = new Set(capture.map((row) => row && row.host));
  for (const provider of excluded) {
    if (!hostSet.has(provider.host)) {
      throw new Error(`excluded provider ${provider.host} is not in the capture — the exclusion cannot be applied`);
    }
  }

  const populationRows = capture.filter((row) => row && !excludedHosts.has(row.host));
  let unreadableIncome = 0;
  const incomes = populationRows.map((row) => {
    const value = Number(row.income7dUsd);
    if (!Number.isFinite(value)) {
      unreadableIncome += 1;
      return null;
    }
    return value;
  });

  const sellers = populationRows.length;
  const thresholds = THRESHOLDS.map((thresholdUsd) => {
    const count = incomes.filter((income) => income !== null && income >= thresholdUsd).length;
    return {
      thresholdUsd,
      sellers: count,
      share: sellers > 0 ? round6(count / sellers) : null,
    };
  });

  return {
    schema: SCHEMA,
    at: captureMeta.at,
    week: isoWeek(captureMeta.at),
    window: { label: marketRow.window ?? "7 days", endsAt: captureMeta.at },
    source: marketRow.source ?? null,
    capture: {
      used: {
        at: captureMeta.at,
        file: captureMeta.file,
        sha256: captureMeta.sha256,
        rows: capture.length,
      },
    },
    population: {
      sellers,
      providers: capture.length,
      unreadableIncome,
      excluded,
    },
    market: {
      at: marketRow.at ?? null,
      income7dCounted: Number.isFinite(Number(marketRow.income7dCounted)) ? Number(marketRow.income7dCounted) : null,
      providers: Number.isFinite(Number(marketRow.providers)) ? Number(marketRow.providers) : null,
      withTransfer: Number.isFinite(Number(marketRow.withTransfer)) ? Number(marketRow.withTransfer) : null,
    },
    thresholds,
  };
}

/** Every problem with a derived row, as reader-facing strings. Empty means publishable. */
export function rowProblems(row) {
  const problems = [];
  if (!row || typeof row !== "object" || Array.isArray(row)) return ["row is not an object"];
  if (row.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(row.schema)}, not ${SCHEMA}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.at))) problems.push("at is not a YYYY-MM-DD date");
  if (!/^\d{4}-W\d{2}$/.test(String(row.week))) problems.push("week is not an ISO week");
  if (!row.capture || !row.capture.used || typeof row.capture.used !== "object") {
    problems.push("capture.used is missing");
  } else {
    const used = row.capture.used;
    if (used.at !== row.at) problems.push(`capture date ${used.at} does not match row date ${row.at}`);
    if (!String(used.file ?? "").startsWith("docs/state/market-snapshots/")) {
      problems.push("capture file is not a market-snapshots path");
    }
    if (!/^[0-9a-f]{16}$/.test(String(used.sha256))) problems.push("capture sha256 is not 16 hex characters");
    if (!Number.isInteger(used.rows) || used.rows <= 0) problems.push("capture rows is not a positive integer");
  }
  if (!row.population || typeof row.population !== "object") {
    problems.push("population is missing");
  } else {
    const { sellers, providers, excluded } = row.population;
    if (!Number.isInteger(sellers) || sellers < 0) problems.push("population.sellers is not a non-negative integer");
    if (!Number.isInteger(providers) || providers <= 0) problems.push("population.providers is not a positive integer");
    if (!Array.isArray(excluded) || excluded.length === 0) {
      problems.push("population.excluded names no outlier — the excluded outlier must be named");
    } else {
      for (const [index, provider] of excluded.entries()) {
        if (!provider || typeof provider.host !== "string" || provider.host.trim() === "") {
          problems.push(`population.excluded[${index}] has no host`);
        }
        if (!Number.isFinite(Number(provider?.income7dUsd))) {
          problems.push(`population.excluded[${index}] has no finite income7dUsd`);
        }
      }
      if (Number.isInteger(sellers) && Number.isInteger(providers) && sellers + excluded.length !== providers) {
        problems.push(`population.sellers (${sellers}) + excluded (${excluded.length}) does not equal providers (${providers})`);
      }
    }
    if (!Number.isInteger(row.population.unreadableIncome) || row.population.unreadableIncome < 0) {
      problems.push("population.unreadableIncome is not a non-negative integer");
    }
  }
  if (!Array.isArray(row.thresholds) || row.thresholds.length !== THRESHOLDS.length) {
    problems.push(`thresholds must carry exactly ${THRESHOLDS.length} thresholds`);
  } else {
    let previous = Infinity;
    for (const [index, entry] of row.thresholds.entries()) {
      const expected = THRESHOLDS[index];
      if (!entry || entry.thresholdUsd !== expected) {
        problems.push(`thresholds[${index}].thresholdUsd is ${JSON.stringify(entry?.thresholdUsd)}, not ${expected}`);
      }
      if (!Number.isInteger(entry?.sellers) || entry.sellers < 0) {
        problems.push(`thresholds[${index}].sellers is not a non-negative integer`);
      } else {
        if (entry.sellers > previous) {
          problems.push(`thresholds[${index}].sellers (${entry.sellers}) rises above the previous lower threshold (${previous})`);
        }
        previous = entry.sellers;
        if (Number.isInteger(row.population?.sellers) && entry.sellers > row.population.sellers) {
          problems.push(`thresholds[${index}].sellers (${entry.sellers}) exceeds population.sellers (${row.population.sellers})`);
        }
        if (row.population?.sellers > 0) {
          const recomputed = round6(entry.sellers / row.population.sellers);
          if (entry.share === null || Math.abs(Number(entry.share) - recomputed) > 1e-6) {
            problems.push(`thresholds[${index}].share is ${entry.share}, not the derived ${recomputed}`);
          }
        }
      }
    }
  }
  return problems;
}

#!/usr/bin/env node
/**
 * #810's guard: the published income excludes unpayable resources, says so, and flags implausible hosts.
 *
 * The rule is computed in `scripts/lib/income-validity.mjs` and written into
 * `market-observatory.generated.json`. This check re-derives it from the committed per-host capture, the committed
 * challenge bodies and the payee sweep, and refuses a published artefact that:
 *
 *   1. does not name every excluded host and its reason, or whose excluded count does not equal the captured rows;
 *   2. publishes a total that is not the sum of the payable rows;
 *   3. has no provenance sentence, or one that omits the excluded count;
 *   4. has a ceiling that is not the nearest-rank 99th percentile of the payable distribution, or silently drops a
 *      flagged host;
 *   5. is rendered without the provenance line where the income number is published.
 *
 * Static, committed bytes only, no network.
 *
 *   node scripts/check-income-validity.mjs        # 0 pass · 1 fail
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveIncomeValidity } from "./lib/income-validity.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const readText = (path) => readFileSync(join(ROOT, path), "utf8");

const fail = (message) => {
  throw new Error(message);
};

export function checkIncomeValidity() {
  const generated = read("apps/console/src/lib/market-observatory.generated.json");
  const providers = read("apps/console/src/lib/market-observatory.providers.json");
  const declarations = read("apps/console/src/lib/challenge-declarations.capture.json");
  const sweep = read("apps/console/src/lib/payee-sweep.generated.json");

  const derived = deriveIncomeValidity({ providers: providers.rows, declarations, sweepRows: sweep.rows });
  const published = generated.income7dUsd?.validity;
  if (!published || typeof published !== "object") fail("the generated snapshot has no income.validity block — run `node scripts/gen-market-observatory.mjs`");
  if (!generated.income7dUsd.provenance) fail("the generated snapshot has no income.provenance line");

  // 1. Every excluded host is named with its reasons, and the count is the captured count.
  if (published.excludedCount !== derived.excludedCount) {
    fail(`published ${published.excludedCount} excluded entries, the capture re-derives ${derived.excludedCount}`);
  }
  const publishedByHost = new Map(published.excluded.map((row) => [row.host, row]));
  for (const row of derived.excluded) {
    const match = publishedByHost.get(row.host);
    if (!match) fail(`${row.host} is excluded by the rule but not named in the published artefact`);
    if (JSON.stringify(match.reasons) !== JSON.stringify(row.reasons)) {
      fail(`${row.host} publishes reasons ${JSON.stringify(match.reasons)}, the rule re-derives ${JSON.stringify(row.reasons)}`);
    }
    if (Math.abs(match.income7dUsd - row.income7dUsd) > 0.01) fail(`${row.host} publishes income ${match.income7dUsd}, the capture has ${row.income7dUsd}`);
  }

  // 2. The published total is the sum of payable rows.
  if (Math.abs(generated.income7dUsd.countedUsd - Math.round(derived.countedUsd)) > 1) {
    fail(`published counted ${generated.income7dUsd.countedUsd}, the payable rows sum to ${Math.round(derived.countedUsd)}`);
  }
  if (Math.round(generated.income7dUsd.countedUsd + generated.income7dUsd.excludedUsd) !== generated.income7dUsd.naiveUsd) {
    fail("counted + excluded does not equal naive");
  }

  // 3. Provenance names the population and the count, and is rendered where the number is published.
  if (!published.excludedCount || !String(generated.income7dUsd.provenance).includes(`${published.excludedCount} example/template or zero-payTo`)) {
    fail("the provenance sentence does not name the number of excluded entries");
  }
  for (const file of ["apps/console/src/components/MarketObservatoryPanel.tsx", "apps/console/src/app/price-index/page.tsx"]) {
    const text = readText(file);
    if (!text.includes("data-income-provenance")) fail(`${file} publishes income without the provenance line`);
  }

  // 4. The ceiling re-derives and every flag is published above it.
  if (published.ceiling.valueUsd !== derived.ceiling.valueUsd) {
    fail(`published ceiling $${published.ceiling.valueUsd}, the payable distribution re-derives $${derived.ceiling.valueUsd}`);
  }
  if (published.ceiling.quantile !== derived.ceiling.quantile) fail("the published ceiling quantile is not the rule's quantile");
  if (published.flaggedCount !== derived.flaggedCount) {
    fail(`published ${published.flaggedCount} flagged hosts, the rule re-derives ${derived.flaggedCount} — a flag was dropped`);
  }
  const publishedFlags = new Set(published.flagged.map((row) => row.host));
  for (const row of derived.flagged) {
    if (!publishedFlags.has(row.host)) fail(`flagged host ${row.host} is missing from the published artefact`);
  }

  return {
    countedUsd: generated.income7dUsd.countedUsd,
    excludedCount: published.excludedCount,
    declarationCount: published.declarationCount,
    ceilingUsd: published.ceiling.valueUsd,
    flaggedCount: published.flaggedCount,
  };
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const summary = checkIncomeValidity();
    console.log(
      `check-income-validity: ok — $${summary.countedUsd.toLocaleString("en-US")} counted, ${summary.excludedCount} unpayable/zero-payTo entries excluded ` +
        `(${summary.declarationCount} declaring themselves an example/template/unpayable), ${summary.flaggedCount} hosts above the $${summary.ceilingUsd} ceiling flagged`,
    );
  } catch (error) {
    console.error(`check-income-validity: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

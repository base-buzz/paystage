#!/usr/bin/env node
/**
 * Publish the market observatory's supply/demand block from the committed row copy (#579, #581).
 *
 * The rows are copied from `/work/ops/docs/state/market-series.jsonl` into
 * `apps/console/src/lib/market-observatory.source.json`, with one repo-only addition: a row whose stored input
 * was never kept carries an `unreproducible` reason (#726). This script reads that committed copy — never the
 * network — and writes the small snapshot `/lab` renders, with the outlier excluded from the aggregate, the
 * excluded host named, and the median recorded as `unknown` with its reason.
 *
 *   node scripts/gen-market-observatory.mjs           # write apps/console/src/lib/market-observatory.generated.json
 *   node scripts/gen-market-observatory.mjs --check   # fail when the committed snapshot is out of step
 *
 * `--check` verifies four things:
 *   1. the source row's invariants (the counted figure is not the naive one, the excluded host is named, and
 *      the parts add up within the stated residual — see `scripts/lib/market-observatory.mjs`);
 *   2. **every line that names a snapshot re-derives from it within the stated tolerance (#726)**, and every
 *      line that cannot be re-derived carries an `unreproducible` reason; a false marker is red as well;
 *   3. the committed generated JSON equals what the source row derives;
 *   4. when the ops volume is mounted, the committed source copy is still byte-identical to the ops row.
 *
 * `PAYSTAGE_MARKET_SERIES` overrides the source path. The tests use it to feed a doctored row, which is how
 * `income7dCounted === income7dNaive` is proven to fail rather than render.
 *
 * Exit 0 written/in step · 10 out of step or row invalid · 2 the source row is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderProvenArtefact, writeProvenArtefact } from "./lib/provenance.mjs";
import { deriveObservatory, latestRowLine, populationStep, PROVIDER_TOLERANCE, rowProblems } from "./lib/market-observatory.mjs";
import { deriveIncomeValidity } from "./lib/income-validity.mjs";
import {
  REDERIVE_TOLERANCE,
  REDERIVE_TOLERANCE_REASON,
  formatDivergence,
  verifyLineAgainstSnapshot,
} from "./lib/market-from-snapshot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPS = "/work/ops/docs/state/market-series.jsonl";
const SOURCE = join(ROOT, "apps/console/src/lib/market-observatory.source.json");
const OUT = join(ROOT, "apps/console/src/lib/market-observatory.generated.json");
/** The committed per-host capture and the bodies the validity rule reads (#810). No network, no ops volume. */
const PROVIDERS = join(ROOT, "apps/console/src/lib/market-observatory.providers.json");
const DECLARATIONS = join(ROOT, "apps/console/src/lib/challenge-declarations.capture.json");
const SWEEP = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const override = process.env.PAYSTAGE_MARKET_SERIES;
const sourcePath = override ? resolve(override) : SOURCE;

if (!existsSync(sourcePath)) {
  fail(2, `market-observatory: no source row at ${sourcePath} — copy the ops row into apps/console/src/lib/market-observatory.source.json`);
}

let row;
/**
 * The committed copy is a **series**, and the page now shows more than the latest day (#618). `history` keeps each row's date and the two figures the panel
 * compares; `row` stays the latest, because every other number on the page is about today.
 */
let history;
let sourceRows;
try {
  const lines = readFileSync(sourcePath, "utf8").trim().split("\n").filter(Boolean);
  const rows = lines.map((line) => JSON.parse(line));
  sourceRows = rows;
  row = JSON.parse(latestRowLine(readFileSync(sourcePath, "utf8")));
  history = rows
    .slice()
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .map((r) => ({
      at: r.at,
      window: r.window ?? null,
      providers: r.providers ?? null,
      withTransfer: r.withTransfer ?? null,
      incomeCountedUsd: r.income7dCounted ?? null,
      incomeNaiveUsd: r.income7dNaive ?? null,
      excluded: (r.excludedProviders ?? []).map((x) => ({ host: x.host, incomeUsd: x.income7dUsd ?? null })),
      /**
       * **The line says why it cannot be re-derived (#726).** R77 found the first captures stored the line but not the provider rows they
       * summed; those rows are kept and labelled, never deleted and never silently trusted. A marker is carried into the published history so
       * the page can print it beside the date rather than leaving a reader to assume every line was verified.
       */
      unreproducible: r.unreproducible
        ? { reason: String(r.unreproducible.reason ?? ""), row: r.unreproducible.row ?? null }
        : null,
      /**
       * **Prices, carried through so the index can plot a percentile** (#642). `null` when a capture predates the field — the page then shows no percentile for that
       * day rather than inventing one, which is the same rule every other number here follows.
       */
      prices: r.prices
        ? { pricedSellers: r.prices.pricedSellers ?? null, p50Usd: r.prices.p50Usd ?? null, p90Usd: r.prices.p90Usd ?? null }
        : null,
    }));
} catch (error) {
  fail(2, `market-observatory: could not parse ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`);
}

const problems = rowProblems(row);
if (problems.length > 0) {
  for (const problem of problems) console.error(`market-observatory: ${problem}`);
  process.exit(10);
}

/**
 * **#810: the validity rule is computed here, over the committed capture, and the recorded line must agree.**
 *
 * The row's own aggregate is the audit: if the declaration/zero-address rule and the recorded counted figure
 * disagree by more than the stated dollar, the capture and the line are not the same measurement and the run is
 * red. The provider capture is pinned to the line by date and sha256, so a stale copy cannot quietly publish.
 */
let providers;
let declarations;
let sweep;
try {
  providers = JSON.parse(readFileSync(PROVIDERS, "utf8"));
  declarations = JSON.parse(readFileSync(DECLARATIONS, "utf8"));
  sweep = JSON.parse(readFileSync(SWEEP, "utf8"));
} catch (error) {
  fail(10, `market-observatory: cannot read the #810 validity inputs: ${error instanceof Error ? error.message : String(error)}`);
}
if (providers.at !== row.at) {
  fail(10, `market-observatory: the provider capture is ${providers.at} but the line is ${row.at}; capture the matching snapshot before publishing`);
}
if (row.snapshotSha256 && !String(providers.sha256).startsWith(String(row.snapshotSha256))) {
  fail(
    10,
    `market-observatory: the provider capture (${String(providers.sha256).slice(0, 8)}) is not the line's snapshot (${String(row.snapshotSha256).slice(0, 8)})`,
  );
}
/**
 * **#746: count the settled population from the committed rows.**
 *
 * `withTransfer` is the number of providers with at least one transfer inside the observatory's 7-day window. The
 * committed capture carries every provider row, so the figure is counted here rather than copied from the line's
 * aggregate. A row without a finite `transfers7d` is not counted as zero — it is the same "missing is unknown" rule
 * the page states.
 */
const providerRows = Array.isArray(providers.rows) ? providers.rows : [];
const derivedPopulation = {
  providers: providerRows.length,
  withTransfer: providerRows.filter(
    (provider) => typeof provider?.transfers7d === "number" && Number.isFinite(provider.transfers7d) && provider.transfers7d > 0,
  ).length,
};
if (derivedPopulation.providers !== row.providers || derivedPopulation.withTransfer !== row.withTransfer) {
  fail(
    10,
    `market-observatory: the committed capture counts ${derivedPopulation.providers.toLocaleString("en-US")} providers / ` +
      `${derivedPopulation.withTransfer.toLocaleString("en-US")} with a transfer, but the line records ` +
      `${Number(row.providers).toLocaleString("en-US")} / ${Number(row.withTransfer).toLocaleString("en-US")} — ` +
      `the capture and the line are not the same measurement`,
  );
}
const validity = deriveIncomeValidity({ providers: providers.rows, declarations, sweepRows: sweep.rows });
if (Math.abs(validity.countedUsd - row.income7dCounted) > 1) {
  fail(
    10,
    `market-observatory: the validity rule sums $${validity.countedUsd.toLocaleString("en-US")} from the capture, but the line records $${Number(row.income7dCounted).toLocaleString("en-US")} counted — the two are not the same measurement`,
  );
}

/**
 * **Re-verify every historical line against the input it names (#726).**
 *
 * When the snapshot is available (the ops volume mounted, or a fixture beside the source) a line that does not
 * re-derive is red: it was appended by a capture that could not reproduce it, which is the failure R77 found. A
 * line without a snapshot must carry an `unreproducible` reason — otherwise the page would show it as if it were
 * checked. The reverse is red too: a marked line that *does* re-derive is a false label and must not ship.
 *
 * In a GitHub checkout the snapshots are absent; the state is reported as `unverifiable`, never as a pass.
 */
let verified = 0;
let unverifiable = 0;
for (const line of sourceRows) {
  if (line.snapshot) {
    const result = verifyLineAgainstSnapshot(line, { candidateDir: dirname(sourcePath), root: ROOT, tolerance: REDERIVE_TOLERANCE });
    if (result.status === "unverifiable") {
      unverifiable += 1;
      continue;
    }
    if (!result.ok) {
      console.error(`market-observatory: line ${line.at} cannot be re-derived from ${result.path}`);
      for (const divergence of result.divergences) console.error(`  ${formatDivergence(divergence)}`);
      console.error(`  tolerance: ${(REDERIVE_TOLERANCE * 100).toFixed(1)}% — ${REDERIVE_TOLERANCE_REASON}`);
      process.exit(10);
    }
    if (line.unreproducible) {
      console.error(
        `market-observatory: line ${line.at} is labelled unreproducible but re-derives from ${result.path}; the label is false and must be removed`,
      );
      process.exit(10);
    }
    verified += 1;
  } else if (typeof line.unreproducible?.reason !== "string" || line.unreproducible.reason.trim() === "") {
    console.error(
      `market-observatory: line ${line.at} has no stored input and no \`unreproducible\` reason; a line that cannot be checked must say so`,
    );
    process.exit(10);
  }
}

const snapshot = { ...deriveObservatory(row, validity, derivedPopulation), history };
/**
 * #745: the proof describes the observatory capture behind the latest line. `snapshotRows` is the
 * capture's own row count when it recorded one; `providers` is what was summed. A short read is
 * refused here rather than published as a market total.
 */
const proof = {
  at: snapshot.at,
  sourceTotal: Number.isInteger(row.snapshotRows) ? row.snapshotRows : snapshot.providers,
  fetched: snapshot.providers,
  label: "market-observatory",
};
const expected = JSON.parse(renderProvenArtefact({ payload: snapshot, ...proof }));

if (CHECK) {
  if (!existsSync(OUT)) {
    fail(10, "market-observatory: the generated file is missing — run without --check");
  }

  const committed = JSON.parse(readFileSync(OUT, "utf8"));
  /**
   * `generatedAt` is the clock, not a published figure. Comparing it would turn a healthy re-run into a red
   * gate for a change that touched nothing — the same lesson `gen-payer-alert.mjs` records.
   */
  const { generatedAt: _committedAt, ...committedBody } = committed;
  const { generatedAt: _derivedAt, ...derivedBody } = expected;
  if (JSON.stringify(committedBody) !== JSON.stringify(derivedBody)) {
    console.error(
      "market-observatory: out of step — the committed snapshot disagrees with the source row; run `node scripts/gen-market-observatory.mjs`",
    );
    process.exit(10);
  }

  /**
   * The committed copy is the build's source of truth, so it must also still be the ops row. This comparison
   * is skipped when there is no ops volume (a GitHub checkout), where the committed bytes are all there is.
   */
  if (!override && existsSync(OPS)) {
    const opsLatest = latestRowLine(readFileSync(OPS, "utf8")).trim();
    const committedLatest = latestRowLine(readFileSync(sourcePath, "utf8")).trim();
    /**
     * #727: the ops row moves twice over two different clocks, and the check has to respect both.
     *
     * **Within an hour** the provider set does not move and the counted figure drifts by a fraction of a percent — R87 measured
     * 0 providers added or gone and 0.13% moved. **Across a day** the population moves properly: the 2026-12-01 snapshot held
     * 125 more providers than its line. Demanding byte-identity therefore failed for a real daily movement, and the tempting fix —
     * loosening everything — would stop the check from catching a stale copy at all.
     *
     * So only the population may differ, and only within the daily movement, and every derived figure must still match exactly.
     */
    const PROVIDER_TOLERANCE = 200;
    if (opsLatest !== committedLatest) {
      let opsRow;
      let committedRow;
      try {
        opsRow = JSON.parse(opsLatest);
        committedRow = JSON.parse(committedLatest);
      } catch {
        console.error("market-observatory: out of step — one of the two rows is not readable JSON");
        process.exit(10);
      }
      const step = populationStep(opsRow, committedRow, PROVIDER_TOLERANCE);
      if (step.ok) {
        console.error(
          `market-observatory: in step within the daily population movement — provider count differs by ${step.providerDelta} (tolerance ${PROVIDER_TOLERANCE}) on the same day, and every derived figure matches`,
        );
      } else {
        console.error(
          "market-observatory: out of step — apps/console/src/lib/market-observatory.source.json no longer matches the latest row of /work/ops/docs/state/market-series.jsonl (" +
            step.reasons.join("; ") +
            ")",
        );
        process.exit(10);
      }
    }
  }

  console.log(
    `market-observatory: in step — ${snapshot.providers.toLocaleString("en-US")} providers, ${snapshot.withTransfer.toLocaleString("en-US")} with a transfer, $${snapshot.income.countedUsd.toLocaleString("en-US")} counted, $${snapshot.income.unattributedUsd} unattributed; ` +
      `${validity.excludedCount} unpayable/zero-payTo ${validity.excludedCount === 1 ? "entry" : "entries"} excluded, ${validity.flaggedCount} host(s) above the $${validity.ceiling.valueUsd} income-per-transfer ceiling; ` +
      `${verified} line(s) re-derived, ${unverifiable} unverifiable here, ${sourceRows.filter((line) => line.unreproducible).length} labelled unreproducible`,
  );
  process.exit(0);
}

writeProvenArtefact({ path: OUT, payload: snapshot, ...proof });
console.log(
  `market-observatory: ${snapshot.at} · ${snapshot.providers.toLocaleString("en-US")} providers · $${snapshot.income.countedUsd.toLocaleString("en-US")} counted of $${snapshot.income.naiveUsd.toLocaleString("en-US")} naive ` +
    `(${validity.excludedCount} unpayable/zero-payTo entries excluded: ${snapshot.income.excluded.map((e) => e.host).join(", ") || "none"}; ` +
    `${validity.flaggedCount} host(s) flagged above $${validity.ceiling.valueUsd}/transfer) → apps/console/src/lib/market-observatory.generated.json`,
);

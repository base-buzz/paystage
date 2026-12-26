/**
 * Sweep history and the payee-rotation count (#1137, paystage half).
 *
 * A **sweep** is one dated `docs/state/host-sweep-YYYY-MM-DD.json`: every host probed once, with
 * the `payTo` its 402 challenge named. A **rotation** is a host whose `payTo` differs between two
 * **adjacent** dated sweeps, with a decoded non-null `payTo` in both:
 *
 *   - a host present in only one of the two sweeps is an add or a remove, never a rotation;
 *   - a host with a null `payTo` in either sweep is a coverage change, not a rotation;
 *   - the denominator is the hosts with a decoded `payTo` in both sweeps.
 *
 * This is the same rule as the ops checkout's `lib/sweep-history.mjs` (#1137); paystage keeps its
 * own copy because the console builds from this repo and may not import the ops tree. The one
 * addition is disclosure: EVM-40 addresses are compared **as written** (like the ops rule), so a
 * checksum re-casing counts as a differing `payTo`. Those hosts are counted separately as
 * `caseOnlyRotations` so a reader can see how many of the count are the same address re-cased
 * (#1749: EVM casing is presentation, not a new payee).
 *
 * Pure functions only. The generator (`scripts/gen-sweep-rotations.mjs`), the guard
 * (`scripts/check-sweep-rotations.mjs`) and the tests all use this file.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** A dated sweep file. The date is the name, not the mtime, so a copy cannot move a sweep in time. */
export const SWEEP_FILE = /^host-sweep-(\d{4}-\d{2}-\d{2})\.json$/;

export const SWEEP_ROTATIONS_SCHEMA = "paystage-sweep-rotations/v1";

export const ROTATION_RULE =
  "A rotation is a host whose payTo differs between two adjacent dated sweeps, with a decoded non-null payTo in both. " +
  "A host present in only one sweep is an add or a remove, never a rotation. A host with a null payTo in either sweep " +
  "is a coverage change, not a rotation. The denominator is the hosts with a decoded payTo in both sweeps. " +
  "EVM-40 addresses are compared as written, so a checksum re-casing is a differing payTo and is reported separately.";

/** Every dated sweep in `dir`, oldest first. Undated files and the 404-class sweep are ignored. */
export function listSweeps(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => SWEEP_FILE.test(name))
    .sort()
    .map((name) => ({ name, date: SWEEP_FILE.exec(name)[1], path: join(dir, name) }));
}

/** Read one sweep: the rows plus the completeness proof the writer stored beside them. */
export function readSweep(path) {
  const bytes = readFileSync(path);
  const data = JSON.parse(bytes.toString("utf8"));
  const rows = Array.isArray(data) ? data : data.rows;
  if (!Array.isArray(rows)) throw new Error(`${path}: no rows array — not a sweep`);
  return {
    rows,
    at: Array.isArray(data) ? null : (data.at ?? null),
    complete: Array.isArray(data) ? null : (data.complete ?? null),
    fetched: Array.isArray(data) ? rows.length : (data.fetched ?? rows.length),
    sourceTotal: Array.isArray(data) ? null : (data.sourceTotal ?? null),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** Host → payTo for one sweep. `null`/empty is no decoded address. Duplicates are reported, not last-wins. */
export function hostPayTo(rows) {
  const byHost = new Map();
  const duplicates = [];
  for (const row of rows ?? []) {
    if (!row || typeof row.host !== "string" || row.host === "") continue;
    if (byHost.has(row.host)) duplicates.push(row.host);
    const payTo = row.payTo === null || row.payTo === undefined || row.payTo === "" ? null : String(row.payTo);
    byHost.set(row.host, payTo);
  }
  return { byHost, duplicates: duplicates.sort() };
}

const EVM_40 = /^0x[0-9a-fA-F]{40}$/;

/** Same EVM address in another checksum casing. Non-EVM strings are case-sensitive and never match here. */
export function isCaseOnlyChange(before, after) {
  return before !== after && EVM_40.test(before) && EVM_40.test(after) && before.toLowerCase() === after.toLowerCase();
}

/** Diff two adjacent dated sweeps. */
export function diffPair(from, to) {
  const rotations = [];
  const caseOnly = [];
  const added = [];
  const removed = [];
  const payeeAppeared = [];
  const payeeDisappeared = [];
  const nullPayeeBoth = [];
  let common = 0;
  let commonWithPayee = 0;

  for (const [host, payTo] of to.byHost) {
    if (!from.byHost.has(host)) {
      added.push(host);
      continue;
    }
    common += 1;
    const before = from.byHost.get(host);
    if (before !== null && payTo !== null) {
      commonWithPayee += 1;
      if (before !== payTo) {
        rotations.push({ host, from: before, to: payTo });
        if (isCaseOnlyChange(before, payTo)) caseOnly.push({ host, from: before, to: payTo });
      }
    } else if (before === null && payTo !== null) {
      payeeAppeared.push(host);
    } else if (before !== null && payTo === null) {
      payeeDisappeared.push(host);
    } else {
      nullPayeeBoth.push(host);
    }
  }
  for (const host of from.byHost.keys()) if (!to.byHost.has(host)) removed.push(host);

  return {
    from: from.date,
    to: to.date,
    hostsInBoth: common,
    hostsWithPayToInBoth: commonWithPayee,
    rotationsObserved: rotations.length,
    rotations: rotations.sort((a, b) => a.host.localeCompare(b.host)),
    caseOnlyRotations: caseOnly.length,
    caseOnly: caseOnly.sort((a, b) => a.host.localeCompare(b.host)),
    added: added.length,
    removed: removed.length,
    payeeAppeared: payeeAppeared.length,
    payeeDisappeared: payeeDisappeared.length,
    nullPayeeBoth: nullPayeeBoth.length,
  };
}

/** The pair span a reader sees, e.g. `2026-12-06 → 2026-12-19`. */
export function pairSpan(report) {
  const dates = (report.pairs ?? []).flatMap((pair) => [pair.from, pair.to]);
  const unique = [...new Set(dates)].sort();
  if (unique.length === 0) return "no adjacent pair";
  return unique.length === 1 ? unique[0] : `${unique[0]} → ${unique.at(-1)}`;
}

/**
 * The one line the row asks for: `rotations observed: N`, with the denominator and dates beside it.
 * The zero wording is explicit that zero is a finding, not a failure.
 */
export function rotationLine(report) {
  const hostCount = Number(report.hostsCompared ?? 0);
  const hosts = hostCount.toLocaleString("en-US");
  const hostWord = hostCount === 1 ? "host" : "hosts";
  const pairs = Number(report.pairsCompared ?? 0);
  const pairWord = pairs === 1 ? "pair" : "pairs";
  const span = pairSpan(report);
  const n = Number(report.rotationsObserved ?? 0);
  const head =
    n === 0
      ? `rotations observed: 0 — zero payee changes across ${hosts} ${hostWord} with a decoded payTo in both sweeps`
      : `rotations observed: ${n} — ${hosts} ${hostWord} with a decoded payTo in both sweeps`;
  return `${head} (${span}; ${pairs} adjacent ${pairWord})`;
}

/**
 * May a new-payer correction factor be applied? Only once at least one rotation has been observed.
 * The refusal is a sentence so a surface can print why, not just that a number is missing.
 */
export function newPayerCorrectionDecision(rotationsObserved) {
  const n = Number(rotationsObserved);
  if (!Number.isFinite(n) || n < 0) {
    return { allowed: false, reason: "unverified: the rotation count is not a number, so no correction can be calibrated" };
  }
  if (n === 0) {
    return {
      allowed: false,
      reason:
        "refused: 0 rotations observed — a new-payer correction factor is a multiplier on market size and has no observed payee change to calibrate it",
    };
  }
  return {
    allowed: true,
    reason: `permitted: ${n.toLocaleString("en-US")} rotation${n === 1 ? "" : "s"} observed; the guard requires at least one`,
  };
}

/**
 * Build the whole record from dated sweeps: every adjacent pair, the totals, and the guard decision.
 * `rawSweeps` are `{date, rows, ...readSweep()}` entries, oldest first.
 */
export function buildRotationRecord(rawSweeps) {
  if (!Array.isArray(rawSweeps) || rawSweeps.length === 0) {
    throw new Error("buildRotationRecord: no dated sweeps");
  }
  const sweeps = rawSweeps
    .map((sweep) => ({ ...sweep, ...hostPayTo(sweep.rows) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const pairs = [];
  for (let i = 1; i < sweeps.length; i += 1) pairs.push(diffPair(sweeps[i - 1], sweeps[i]));
  const rotationsObserved = pairs.reduce((sum, pair) => sum + pair.rotationsObserved, 0);
  const hostsCompared = pairs.reduce((sum, pair) => sum + pair.hostsWithPayToInBoth, 0);
  const caseOnlyRotations = pairs.reduce((sum, pair) => sum + pair.caseOnlyRotations, 0);

  const record = {
    schema: SWEEP_ROTATIONS_SCHEMA,
    rule: ROTATION_RULE,
    sweeps: sweeps.map((sweep) => ({
      date: sweep.date,
      file: `docs/state/${sweep.name ?? sweep.path?.split("/").pop() ?? ""}`,
      rows: sweep.rows.length,
      at: sweep.at ?? null,
      complete: sweep.complete ?? null,
      fetched: sweep.fetched ?? sweep.rows.length,
      sourceTotal: sweep.sourceTotal ?? null,
      sha256: sweep.sha256 ?? null,
      duplicateHosts: sweep.duplicates?.length ?? 0,
    })),
    pairs: pairs.map((pair) => ({
      from: pair.from,
      to: pair.to,
      hostsInBoth: pair.hostsInBoth,
      hostsWithPayToInBoth: pair.hostsWithPayToInBoth,
      rotationsObserved: pair.rotationsObserved,
      rotations: pair.rotations,
      caseOnlyRotations: pair.caseOnlyRotations,
      caseOnly: pair.caseOnly,
      added: pair.added,
      removed: pair.removed,
      payeeAppeared: pair.payeeAppeared,
      payeeDisappeared: pair.payeeDisappeared,
      nullPayeeBoth: pair.nullPayeeBoth,
    })),
    rotationsObserved,
    hostsCompared,
    pairsCompared: pairs.length,
    caseOnlyRotations,
    newPayerCorrection: newPayerCorrectionDecision(rotationsObserved),
  };
  record.line = rotationLine(record);
  return record;
}

/** Problems that make a committed record unpublishable. Empty means it re-derives and is well-formed. */
export function rotationRecordProblems(record, recomputed = null) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the rotation record is missing or not an object"];
  if (record.schema !== SWEEP_ROTATIONS_SCHEMA) problems.push(`schema is ${record.schema ?? "missing"}, expected ${SWEEP_ROTATIONS_SCHEMA}`);
  if (!Array.isArray(record.pairs) || record.pairs.length === 0) problems.push("no adjacent sweep pair — a rotation needs two dated sweeps");
  if (!Number.isInteger(record.rotationsObserved) || record.rotationsObserved < 0) problems.push("rotationsObserved is not a non-negative integer");
  if (!Number.isInteger(record.hostsCompared) || record.hostsCompared < 0) problems.push("hostsCompared is not a non-negative integer");
  if (!Number.isInteger(record.pairsCompared) || record.pairsCompared < 1) problems.push("pairsCompared is not a positive integer");
  if (!Number.isInteger(record.caseOnlyRotations) || record.caseOnlyRotations < 0) problems.push("caseOnlyRotations is not a non-negative integer");
  if (record.caseOnlyRotations > record.rotationsObserved) problems.push("caseOnlyRotations exceeds rotationsObserved");
  if (typeof record.line !== "string" || !/^rotations observed: \d+/.test(record.line)) problems.push("line is not the `rotations observed: N` sentence");
  if (!record.newPayerCorrection || typeof record.newPayerCorrection.allowed !== "boolean") {
    problems.push("newPayerCorrection guard decision is missing");
  } else if (record.newPayerCorrection.allowed !== (record.rotationsObserved > 0)) {
    problems.push("the newPayerCorrection guard does not match the observed rotation count");
  }
  for (const pair of record.pairs ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pair.from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(pair.to ?? "")) {
      problems.push(`pair ${pair.from ?? "?"} → ${pair.to ?? "?"} does not carry two dates`);
    }
    if (!(pair.from < pair.to)) problems.push(`pair ${pair.from} → ${pair.to} is not ordered oldest first`);
    if (pair.rotationsObserved !== (pair.rotations?.length ?? 0)) problems.push(`pair ${pair.from} → ${pair.to}: rotationsObserved does not equal its rotation list`);
    if (pair.caseOnlyRotations !== (pair.caseOnly?.length ?? 0)) problems.push(`pair ${pair.from} → ${pair.to}: caseOnlyRotations does not equal its case-only list`);
    if (pair.hostsWithPayToInBoth > pair.hostsInBoth) problems.push(`pair ${pair.from} → ${pair.to}: payTo-bearing hosts exceed hosts in both`);
  }
  const summed = (record.pairs ?? []).reduce((sum, pair) => sum + (pair.rotationsObserved ?? 0), 0);
  if (record.rotationsObserved !== summed) problems.push(`rotationsObserved ${record.rotationsObserved} does not equal the pair sum ${summed}`);
  const summedHosts = (record.pairs ?? []).reduce((sum, pair) => sum + (pair.hostsWithPayToInBoth ?? 0), 0);
  if (record.hostsCompared !== summedHosts) problems.push(`hostsCompared ${record.hostsCompared} does not equal the pair sum ${summedHosts}`);
  if (recomputed && record.line !== recomputed.line) problems.push(`line drifted: committed "${record.line}" vs re-derived "${recomputed.line}"`);
  if (recomputed && record.rotationsObserved !== recomputed.rotationsObserved) {
    problems.push(`rotationsObserved drifted: committed ${record.rotationsObserved} vs re-derived ${recomputed.rotationsObserved}`);
  }
  return problems;
}

/** The four narrow shapes of a new-payer correction factor (same detector as the ops guard). */
export const CORRECTION_FACTOR_PATTERNS = [
  { kind: "constant", re: /\b(?:NEW|UNSEEN)_?PAY(?:ER|EE)S?[_-]?(?:CORRECTION|FACTOR|MULTIPLIER|UPLIFT)\b/g },
  { kind: "camelCase", re: /\b(?:new|unseen)(?:Payer|Payee)s?(?:Correction|Factor|Multiplier|Uplift)\b/g },
  { kind: "function", re: /\b(?:apply|adjust|scale|calibrate)(?:New|Unseen)(?:Payer|Payee)\w*(?:Correction|Factor|Multiplier|Uplift)\w*\b/g },
  {
    kind: "copy",
    re: /(?:(?:apply|applies|applied|use|uses|used|multiply|multiplies)\s+(?:a\s+|the\s+)?new[- ]pay(?:er|ee)[- ]?(?:correction|factor|uplift|multiplier)|new[- ]pay(?:er|ee)[- ](?:correction|factor|uplift|multiplier)\s*(?:of|=|:)?\s*[+\-]?\d)/gi,
  },
];

/** A sentence that forbids the factor is legitimate copy, not an application of it. */
const REFUSAL_COPY = /\b(?:never|refuse[ds]?|prohibit(?:ed)?|forbid(?:den)?|must not|do not|don't|without)\b/i;

/** Find named correction factors in `{label, text}` sources. Comments are scanned; the detector is narrow. */
export function scanCorrectionFactors(sources) {
  const matches = [];
  for (const { label, text } of sources) {
    const lines = String(text ?? "").split("\n");
    lines.forEach((line, index) => {
      for (const { kind, re } of CORRECTION_FACTOR_PATTERNS) {
        re.lastIndex = 0;
        if (re.test(line)) {
          if (kind === "copy" && REFUSAL_COPY.test(line)) continue;
          matches.push({ kind, file: label, line: index + 1, text: line.trim() });
        }
      }
    });
  }
  return matches;
}

/**
 * The refusal rule: a correction factor is refused while `rotationsObserved` is 0. When a factor is
 * found under zero rotations, that is a failure. Once at least one rotation exists the guard permits
 * a factor, but no factor is published by this repo.
 */
export function newPayerCorrectionProblems(record, factors) {
  const problems = [];
  const decision = newPayerCorrectionDecision(record?.rotationsObserved ?? 0);
  if (!decision.allowed && (factors?.length ?? 0) > 0) {
    for (const factor of factors) {
      problems.push(`${factor.file}:${factor.line} [${factor.kind}] ${factor.text}`);
    }
  }
  return problems;
}

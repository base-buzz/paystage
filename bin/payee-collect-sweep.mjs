#!/usr/bin/env node
/**
 * Collect the payee address set (#1361), re-derived from the newest clean host pass (#1394).
 *
 *   node bin/payee-collect-sweep.mjs --ingest --require-clean-pass
 *   node bin/payee-collect-sweep.mjs --addresses docs/state/payee-collection.json --limit 5 --out report.json
 *
 * Every run reads the committed state (`docs/state/payee-collection.json`) and, when a clean pass
 * exists under `docs/research/*-fresh-host-sweep-*.json`, re-derives the address set from the newest
 * complete clean pass's target-host rows — excluding the zero address. The committed state records
 * the universe; the clean pass is the instrument. `--require-clean-pass` makes a missing/behind
 * clean pass fail closed instead of silently collecting a stale list.
 *
 * Non-EVM payees (Solana/Stellar) are part of the recorded universe. Since #1734 they are collected
 * too, by `bin/payee-collect-non-evm.mjs`: one serialised, paced run over the whole non-EVM subset
 * (the public Solana RPC 429s under concurrency), writing the same `payee_observations` rows under
 * `solana-rpc` / `stellar-horizon` source names. `--skip-non-evm` keeps the old EVM-only behaviour and
 * labels them `skipped_non_evm` in the report. They are never silently dropped.
 *
 * Reads the address set, invokes `bin/payee-collect.mjs` for each EVM address with bounded
 * concurrency, and — with `--ingest` — writes rows carrying `observed_at` to `payee_observations`.
 * The store-level `last_collected_at` is the newest `observed_at` across those rows; this script
 * does not invent a second clock.
 *
 * A run is successful only when every address produced observations and, with `--ingest`, every
 * ingest was accepted. A partial run exits 1 and names each failed address; it never reports a
 * partial sweep as complete.
 *
 * Exit codes: 0 all EVM addresses collected · 1 at least one address failed · 2 bad usage, unreadable
 * address set, missing clean pass when required, or missing store credentials when `--ingest` was
 * requested · 64 usage.
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const EVM_CASE_INSENSITIVE_RE = /^0x[0-9a-f]{40}$/i;
const OTHER_PAYEE_RE = /^(?:nano_[13][0-9a-z]{59}|[A-Za-z0-9]{20,128})$/;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const CLEAN_PASS_RE = /(?:^|-)fresh-host-sweep-\d{4}-\d{2}-\d{2}\.json$/;
const CLEAN_PASS_STATE_RE = /^host-sweep-.*-(?:clean|fresh)\.json$/;
const DAILY_SWEEP_RE = /^host-sweep-\d{4}-\d{2}-\d{2}\.json$/;
const CENSUS_PAYTO_RE = /^census-payto-\d{4}-\d{2}-\d{2}\.json$/;

export function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function canonicalPayee(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (EVM_CASE_INSENSITIVE_RE.test(raw)) return raw.toLowerCase();
  return raw;
}

export function isEvmPayee(value) {
  return EVM_ADDRESS_RE.test(String(value ?? ""));
}

export function isValidPayee(value) {
  const canonical = canonicalPayee(value);
  if (!canonical) return false;
  return EVM_ADDRESS_RE.test(canonical) || OTHER_PAYEE_RE.test(canonical);
}

export function parseSweepArgs(argv = process.argv.slice(2)) {
  const argValue = (name, fallback = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  const numberArg = (name, fallback, { min = 0 } = {}) => {
    const raw = argValue(name);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min}, got ${raw}`);
    return n;
  };
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    ingest: argv.includes("--ingest"),
    requireCleanPass: argv.includes("--require-clean-pass"),
    checkInput: argv.includes("--check-input"),
    json: argv.includes("--json"),
    skipNonEvm: argv.includes("--skip-non-evm"),
    addresses: argValue("--addresses", "docs/state/payee-collection.json"),
    cleanPassDir: argValue("--clean-pass-dir", "docs/research"),
    dailySweepDir: argValue("--daily-sweep-dir", "docs/state"),
    collector: argValue("--collector", "bin/payee-collect.mjs"),
    nonEvmCollector: argValue("--non-evm-collector", "bin/payee-collect-non-evm.mjs"),
    out: argValue("--out"),
    concurrency: numberArg("--concurrency", 4, { min: 1 }),
    limit: numberArg("--limit", null, { min: 1 }),
    offset: numberArg("--offset", 0, { min: 0 }),
    timeoutMs: numberArg("--timeout-ms", 180_000, { min: 1 }),
    nonEvmIntervalMs: numberArg("--non-evm-interval-ms", 1_000, { min: 0 }),
    nonEvmTimeoutMs: numberArg("--non-evm-timeout-ms", 1_800_000, { min: 1 }),
  };
}

/**
 * Read the buyer-class labels (#1629) from `docs/state/monitor-wallets.json`.
 *
 * The payee/payer store has no `buyer_class` field, so row #1629's drop-if records the class in
 * the separate monitor-wallets file. The collector attaches the label to any selected address
 * that carries one and counts the rest as unlabelled; labelled spend is shown beside demand and
 * never summed into it.
 */
export function readBuyerClassLabels(text, source = "docs/state/monitor-wallets.json") {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  if (!data || !Array.isArray(data.wallets)) throw new Error(`${source} must carry a wallets[] array`);
  const classes = new Set(["monitor", "test", "integration-test"]);
  const addresses = new Map();
  for (const wallet of data.wallets) {
    const address = canonicalPayee(wallet?.address);
    if (!address) throw new Error(`${source} has a wallet with no address`);
    if (!classes.has(wallet?.buyer_class)) {
      throw new Error(`${source} wallet ${address} has invalid buyer_class ${JSON.stringify(wallet?.buyer_class)}`);
    }
    if (!wallet?.source || !wallet?.date) throw new Error(`${source} wallet ${address} lacks a source or date`);
    addresses.set(address, {
      address,
      buyer_class: wallet.buyer_class,
      chain: wallet.chain ?? null,
      label: wallet.label ?? null,
      source: wallet.source,
      date: wallet.date,
    });
  }
  return {
    schema: data.schema ?? null,
    measured_at: data.measured_at ?? null,
    addresses,
  };
}

/**
 * Read and validate an address set. Accepts the state file shape `{payees:[…]}` (or
 * `{addresses:[…]}` / a bare array). EVM addresses are lowercased; non-EVM (Solana/other) casing is
 * preserved. The zero address is refused — it is not a payee.
 */
export function readAddressSet(text, source = "address set") {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const list = Array.isArray(data) ? data : (data?.payees ?? data?.addresses);
  if (!Array.isArray(list)) throw new Error(`${source} must carry a payees[] array`);
  const valid = [];
  const seen = new Set();
  const invalid = [];
  const zeros = [];
  for (const raw of list) {
    const address = canonicalPayee(raw);
    if (address === ZERO_ADDRESS) { zeros.push(String(raw)); continue; }
    if (!address || !isValidPayee(address)) {
      invalid.push(String(raw));
      continue;
    }
    if (seen.has(address)) continue;
    seen.add(address);
    valid.push(address);
  }
  if (zeros.length > 0) throw new Error(`${source}: zero address is not a payee`);
  if (invalid.length > 0) {
    throw new Error(`${source} contains ${invalid.length} invalid address(es), first: ${invalid[0]}`);
  }
  return { payees: valid, metadata: Array.isArray(data) ? {} : data };
}

/** Derive the clean-pass address set from its target-host rows, excluding the zero address. */
export function derivePayeesFromCleanPass(sweep) {
  if (!sweep || typeof sweep !== "object" || !Array.isArray(sweep.rows)) {
    throw new Error("clean pass has no rows[] array");
  }
  if (sweep.complete !== true) throw new Error("clean pass is not complete (complete !== true)");
  const sourceTotal = Number(sweep.sourceTotal);
  if (!Number.isInteger(sourceTotal) || sourceTotal <= 0) throw new Error("clean pass has no positive sourceTotal");
  if (sweep.fetched != null && Number(sweep.fetched) !== sourceTotal) {
    throw new Error(`clean pass fetched ${sweep.fetched} is not sourceTotal ${sourceTotal}`);
  }
  if (sweep.rows.length !== sourceTotal) {
    throw new Error(`clean pass has ${sweep.rows.length} rows, expected sourceTotal ${sourceTotal} target-host rows`);
  }
  const set = new Set();
  let includingZero = 0;
  const lowercased = new Set();
  let zeroPresent = false;
  for (const row of sweep.rows) {
    if (Number(row?.status) !== 402) continue;
    const raw = String(row?.payTo ?? "").trim();
    if (!raw) continue;
    const value = canonicalPayee(raw);
    if (!value || !isValidPayee(value)) throw new Error(`clean pass row ${row?.host ?? "?"} has invalid payTo ${JSON.stringify(raw)}`);
    lowercased.add(raw.toLowerCase());
    if (value === ZERO_ADDRESS) { zeroPresent = true; continue; }
    set.add(value);
  }
  const payees = [...set].sort();
  includingZero = lowercased.size;
  return {
    payees,
    includingZero,
    zeroPresent,
    complete: sweep.complete,
    rows: sweep.rows.length,
    sourceTotal,
    fetched: sweep.fetched ?? null,
    evm: payees.filter(isEvmPayee).length,
    nonEvm: payees.filter((x) => !isEvmPayee(x)).length,
  };
}

/**
 * Derive the census payTo address set from the committed census snapshot (#1626): every row
 * carrying a payTo, canonicalised, excluding the zero address. A malformed payTo fails closed.
 */
export function derivePayeesFromCensus(census) {
  if (!census || typeof census !== "object" || !Array.isArray(census.rows)) {
    throw new Error("census payTo snapshot has no rows[] array");
  }
  const set = new Set();
  const hosts = new Set();
  let rows = 0;
  let zeroPresent = false;
  for (const row of census.rows) {
    const raw = String(row?.payTo ?? "").trim();
    if (!raw) continue;
    const value = canonicalPayee(raw);
    if (!value || !isValidPayee(value)) {
      throw new Error(`census payTo row ${row?.host ?? "?"} has invalid payTo ${JSON.stringify(raw)}`);
    }
    rows += 1;
    hosts.add(String(row?.host ?? "").toLowerCase());
    if (value === ZERO_ADDRESS) { zeroPresent = true; continue; }
    set.add(value);
  }
  const payees = [...set].sort();
  return {
    payees,
    rows,
    hosts: hosts.size,
    zeroPresent,
    evm: payees.filter(isEvmPayee).length,
    nonEvm: payees.filter((x) => !isEvmPayee(x)).length,
  };
}

/** Union canonical payee lists, deduping case-insensitively while keeping the first spelling seen. */
export function unionPayees(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const raw of list ?? []) {
      const value = canonicalPayee(raw);
      if (!value) continue;
      const key = value.toLowerCase();
      if (!map.has(key)) map.set(key, value);
    }
  }
  return [...map.values()].sort();
}

/**
 * Derive the EVM payees behind the 126 Solana-first hosts from the R604 capture (#1643).
 * R604 queried all 55 EVM payees these hosts advertise; every row is an EVM address. The
 * caller unions these with the clean pass and census so the committed set re-derives.
 */
export function derivePayeesFromSolanaFirstEvm(capture) {
  if (!capture || typeof capture !== "object" || !Array.isArray(capture.payees)) {
    throw new Error("Solana-first EVM capture has no payees[] array");
  }
  const set = new Set();
  for (const row of capture.payees) {
    const value = canonicalPayee(row?.payee);
    if (!value || !isValidPayee(value)) {
      throw new Error(`Solana-first EVM capture row has invalid payee ${JSON.stringify(row?.payee)}`);
    }
    if (!isEvmPayee(value)) {
      throw new Error(`Solana-first EVM capture row ${value} is not an EVM address`);
    }
    if (value === ZERO_ADDRESS) throw new Error("Solana-first EVM capture contains the zero address");
    set.add(value);
  }
  const payees = [...set].sort();
  return { payees, rows: capture.payees.length, evm: payees.length, nonEvm: 0 };
}

/** Find the newest committed census payTo snapshot under docs/state/census-payto-YYYY-MM-DD.json. */
export function findNewestCensusPayTo(repoRoot, dir = "docs/state") {
  const base = isAbsolute(dir) ? dir : resolve(repoRoot, dir);
  const candidates = readSweepCandidates(base, dir, CENSUS_PAYTO_RE);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aAt = Date.parse(a.data?.computed_at ?? a.data?.census?.at ?? "");
    const bAt = Date.parse(b.data?.computed_at ?? b.data?.census?.at ?? "");
    if (Number.isFinite(aAt) && Number.isFinite(bAt) && aAt !== bAt) return bAt - aAt;
    return b.file.localeCompare(a.file);
  });
  return candidates[0];
}

/** Read every matching JSON row file from a directory, validating its `at` date. */
function readSweepCandidates(base, relDir, pattern) {
  if (!existsSync(base)) return [];
  const candidates = [];
  const prefix = relDir.replace(/\/+$/, "");
  for (const name of readdirSync(base).sort()) {
    if (!pattern.test(name)) continue;
    const absPath = join(base, name);
    const text = readFileSync(absPath, "utf8");
    let data;
    try { data = JSON.parse(text); }
    catch (error) { throw new Error(`${name} is not valid JSON: ${error instanceof Error ? error.message : error}`); }
    if (!Number.isFinite(Date.parse(data?.at))) throw new Error(`${name} has no parseable at date`);
    candidates.push({
      file: `${prefix}/${name}`,
      absPath,
      at: data.at,
      date: String(data.at).slice(0, 10),
      text,
      sha256: sha256Hex(text),
      data,
    });
  }
  return candidates;
}

function newestCandidate(candidates) {
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const atDiff = Date.parse(b.at) - Date.parse(a.at);
    return atDiff !== 0 ? atDiff : b.file.localeCompare(a.file);
  });
  return candidates[0];
}

/**
 * Find the newest clean pass by its `at` date. Clean passes live under
 * `docs/research/*-fresh-host-sweep-*.json`; a clean pass written beside the daily sweeps as
 * `docs/state/host-sweep-<date>-clean.json` is also accepted.
 */
export function findNewestCleanPass(repoRoot, dir = "docs/research", stateDir = "docs/state") {
  const base = isAbsolute(dir) ? dir : resolve(repoRoot, dir);
  const relDir = isAbsolute(dir) ? dir : dir;
  const candidates = readSweepCandidates(base, relDir, CLEAN_PASS_RE);
  if (stateDir) {
    const stateBase = isAbsolute(stateDir) ? stateDir : resolve(repoRoot, stateDir);
    candidates.push(...readSweepCandidates(stateBase, stateDir, CLEAN_PASS_STATE_RE));
  }
  return newestCandidate(candidates);
}

/**
 * Find the newest scheduled daily host sweep (`docs/state/host-sweep-<YYYY-MM-DD>.json`).
 * The daily sweep is the freshness floor: a clean pass older than this file is behind it.
 * Non-dated probe files such as `host-sweep-404-2026-12-06.json` are not daily sweeps.
 */
export function findNewestDailySweep(repoRoot, dir = "docs/state") {
  const base = isAbsolute(dir) ? dir : resolve(repoRoot, dir);
  return newestCandidate(readSweepCandidates(base, dir, DAILY_SWEEP_RE));
}

/**
 * The row's check: does a clean pass exist that is newer than the latest daily host sweep?
 * Fails when there is no clean pass, or when the newest daily sweep is at least as new as the
 * newest clean pass (so no clean pass is newer than it).
 */
export function evaluateInputFreshness({ cleanPass, dailySweep, cleanPassDir = "docs/research" } = {}) {
  const problems = [];
  if (!cleanPass) {
    problems.push(`no clean pass found under ${cleanPassDir} (*-fresh-host-sweep-*.json)`);
  } else if (dailySweep) {
    const cp = Date.parse(cleanPass.at);
    const ds = Date.parse(dailySweep.at);
    if (!(cp > ds)) {
      problems.push(
        `clean pass ${cleanPass.file}@${cleanPass.at} is not newer than the newest daily sweep ` +
          `${dailySweep.file}@${dailySweep.at}`,
      );
    }
  }
  return {
    ok: problems.length === 0,
    problems,
    clean_pass: cleanPass
      ? { file: cleanPass.file, at: cleanPass.at, date: cleanPass.date, sha256: cleanPass.sha256 }
      : null,
    newest_daily_sweep: dailySweep
      ? { file: dailySweep.file, at: dailySweep.at, date: dailySweep.date, sha256: dailySweep.sha256 }
      : null,
  };
}

function inputMetadata(candidate, kind, derived) {
  return {
    kind,
    file: candidate.file,
    at: candidate.at,
    date: candidate.date,
    sha256: candidate.sha256,
    rows: derived ? derived.rows : candidate.data?.rows?.length ?? null,
    complete: derived ? derived.complete : candidate.data?.complete ?? null,
    sourceTotal: derived ? derived.sourceTotal : Number(candidate.data?.sourceTotal) || null,
    fetched: derived ? derived.fetched : candidate.data?.fetched ?? null,
    evm_payees: derived ? derived.evm : null,
    non_evm_payees: derived ? derived.nonEvm : null,
    zero_address_excluded: true,
    including_zero: derived ? derived.includingZero : null,
  };
}

export function resolveAddressSet({
  repoRoot,
  addressesPath,
  cleanPassDir = "docs/research",
  dailySweepDir = "docs/state",
  requireCleanPass = false,
  useCleanPass = true,
  censusPaytoFile = null,
  solanaFirstEvmFile = "docs/research/r604-base-usdc-incoming-2026-12-18.json",
}) {
  if (!existsSync(addressesPath)) throw new Error(`address set not found: ${addressesPath}`);
  const stateRel = relative(repoRoot, addressesPath).split(sep).join("/") || addressesPath;
  const stateSet = readAddressSet(readFileSync(addressesPath, "utf8"), stateRel);
  const stateOnly = () => ({
    payees: stateSet.payees,
    metadata: stateSet.metadata,
    statePayees: stateSet.payees,
    cleanPass: null,
    dailySweep: null,
    census: null,
    input: null,
    derived: null,
    stateAgrees: null,
    freshness: null,
  });
  if (!useCleanPass) return stateOnly();

  const cleanPass = findNewestCleanPass(repoRoot, cleanPassDir, dailySweepDir);
  const dailySweep = findNewestDailySweep(repoRoot, dailySweepDir);
  let chosen = null;
  let kind = null;
  if (cleanPass && dailySweep && Date.parse(cleanPass.at) <= Date.parse(dailySweep.at)) {
    if (requireCleanPass) {
      throw new Error(
        `clean pass ${cleanPass.file}@${cleanPass.at} is behind the newest daily sweep ` +
          `${dailySweep.file}@${dailySweep.at}; --require-clean-pass refuses a stale input`,
      );
    }
    chosen = dailySweep;
    kind = "daily-sweep";
  } else if (cleanPass) {
    chosen = cleanPass;
    kind = "clean-pass";
  } else if (dailySweep) {
    if (requireCleanPass) {
      throw new Error(
        `no clean pass is newer than the newest daily sweep ${dailySweep.file}@${dailySweep.at}; ` +
          `--require-clean-pass refuses to derive without a current clean pass`,
      );
    }
    chosen = dailySweep;
    kind = "daily-sweep";
  } else {
    if (requireCleanPass) {
      throw new Error(`no clean pass found under ${cleanPassDir} (*-fresh-host-sweep-*.json); --require-clean-pass refuses a stale list`);
    }
    return stateOnly();
  }

  const cleanDerived = derivePayeesFromCleanPass(chosen.data);
  const censusCandidate = censusPaytoFile
    ? (() => {
        const abs = isAbsolute(censusPaytoFile) ? censusPaytoFile : resolve(repoRoot, censusPaytoFile);
        if (!existsSync(abs)) return null;
        const text = readFileSync(abs, "utf8");
        let data;
        try { data = JSON.parse(text); }
        catch (error) { throw new Error(`${censusPaytoFile} is not valid JSON: ${error instanceof Error ? error.message : error}`); }
        return {
          file: relative(repoRoot, abs).split(sep).join("/") || censusPaytoFile,
          absPath: abs,
          text,
          sha256: sha256Hex(text),
          data,
        };
      })()
    : findNewestCensusPayTo(repoRoot, dailySweepDir);
  const censusDerived = censusCandidate ? derivePayeesFromCensus(censusCandidate.data) : null;
  const cleanAndCensus = censusDerived
    ? unionPayees(cleanDerived.payees, censusDerived.payees)
    : cleanDerived.payees;
  const censusAdditions = cleanAndCensus.length - cleanDerived.payees.length;
  const solanaFirstCandidate = (() => {
    if (!solanaFirstEvmFile) return null;
    const abs = isAbsolute(solanaFirstEvmFile) ? solanaFirstEvmFile : resolve(repoRoot, solanaFirstEvmFile);
    if (!existsSync(abs)) return null;
    const text = readFileSync(abs, "utf8");
    let data;
    try { data = JSON.parse(text); }
    catch (error) { throw new Error(`${solanaFirstEvmFile} is not valid JSON: ${error instanceof Error ? error.message : error}`); }
    return {
      file: relative(repoRoot, abs).split(sep).join("/") || solanaFirstEvmFile,
      absPath: abs,
      text,
      sha256: sha256Hex(text),
      data,
    };
  })();
  const solanaFirstDerived = solanaFirstCandidate ? derivePayeesFromSolanaFirstEvm(solanaFirstCandidate.data) : null;
  const combinedPayees = solanaFirstDerived
    ? unionPayees(cleanAndCensus, solanaFirstDerived.payees)
    : cleanAndCensus;
  const solanaFirstAdditions = combinedPayees.length - cleanAndCensus.length;
  const solanaFirstMeta = solanaFirstCandidate && solanaFirstDerived
    ? {
        file: solanaFirstCandidate.file,
        sha256: solanaFirstCandidate.sha256,
        measured_at: solanaFirstCandidate.data?.at ?? null,
        rows: solanaFirstDerived.rows,
        distinct_payees: solanaFirstDerived.payees.length,
        evm_payees: solanaFirstDerived.evm,
        non_evm_payees: solanaFirstDerived.nonEvm,
        additions_beyond_clean_census: solanaFirstAdditions,
      }
    : null;
  const censusMeta = censusCandidate && censusDerived
    ? {
        file: censusCandidate.file,
        sha256: censusCandidate.sha256,
        computed_at: censusCandidate.data?.computed_at ?? null,
        hosts_with_payTo: censusDerived.hosts,
        rows_with_payTo: censusDerived.rows,
        distinct_payees: censusDerived.payees.length,
        evm_payees: censusDerived.evm,
        non_evm_payees: censusDerived.nonEvm,
        additions_beyond_clean_pass: censusAdditions,
        evm_additions_beyond_clean_pass: cleanAndCensus.filter(isEvmPayee).length - cleanDerived.evm,
        non_evm_additions_beyond_clean_pass: cleanAndCensus.filter((x) => !isEvmPayee(x)).length - cleanDerived.nonEvm,
      }
    : null;
  const derived = {
    ...cleanDerived,
    payees: combinedPayees,
    evm: combinedPayees.filter(isEvmPayee).length,
    nonEvm: combinedPayees.filter((x) => !isEvmPayee(x)).length,
    cleanPassPayees: cleanDerived.payees.length,
    cleanPassEvm: cleanDerived.evm,
    cleanPassNonEvm: cleanDerived.nonEvm,
    census: censusMeta,
    solanaFirst: solanaFirstMeta,
  };
  const stateAgrees = combinedPayees.length === stateSet.payees.length &&
    combinedPayees.every((address, index) => address === stateSet.payees[index]);
  const cleanPassMeta = cleanPass
    ? {
        file: cleanPass.file,
        at: cleanPass.at,
        date: cleanPass.date,
        sha256: cleanPass.sha256,
        rows: cleanPass.data.rows.length,
        complete: cleanPass.data.complete,
      }
    : null;
  const dailySweepMeta = dailySweep
    ? {
        file: dailySweep.file,
        at: dailySweep.at,
        date: dailySweep.date,
        sha256: dailySweep.sha256,
        rows: dailySweep.data.rows.length,
        complete: dailySweep.data.complete,
      }
    : null;
  return {
    payees: derived.payees,
    metadata: stateSet.metadata,
    statePayees: stateSet.payees,
    cleanPass: cleanPassMeta,
    dailySweep: dailySweepMeta,
    census: censusMeta,
    solanaFirst: solanaFirstMeta,
    input: inputMetadata(chosen, kind, cleanDerived),
    derived,
    stateAgrees,
    freshness: evaluateInputFreshness({ cleanPass, dailySweep, cleanPassDir }),
  };
}

function runCollector({ repoRoot, collector, address, ingest, timeoutMs }) {
  const collectorPath = isAbsolute(collector) ? collector : resolve(repoRoot, collector);
  const args = [collectorPath, "--address", address, "--quiet"];
  if (ingest) args.push("--ingest");
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, {
      cwd: repoRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 4_000) stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 4_000) stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ address, ok: false, code: null, timedOut, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const ingested = Number(/ingested\s+(\d+)\s+observation row/.exec(stdout)?.[1] ?? 0);
      resolvePromise({ address, ok: code === 0 && !timedOut, code, timedOut, ingested, stdout, stderr });
    });
  });
}

/**
 * Run the non-EVM collector once over every Solana/Stellar address.
 *
 * One process, not one per address, on purpose: the public Solana RPC 429s under concurrency
 * (measured 2026-12-20), so the collector serialises its own requests and paces them with
 * `--interval-ms`. Spawning 107 collectors in parallel is exactly the load that gets throttled.
 * The child prints one summary line per payee; the count of `observed`/`unknown` lines is what the
 * sweep reports, and its exit code decides success.
 */
function runNonEvmCollector({ repoRoot, collector, addresses, ingest, intervalMs, timeoutMs }) {
  if (addresses.length === 0) return Promise.resolve({ addresses: [], ok: true, code: 0, timedOut: false, stdout: "", stderr: "", observed: 0, unknown: 0, ingested: 0 });
  const collectorPath = isAbsolute(collector) ? collector : resolve(repoRoot, collector);
  const args = [collectorPath, "--interval-ms", String(intervalMs)];
  for (const address of addresses) args.push("--address", address);
  if (ingest) args.push("--ingest");
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, args, { cwd: repoRoot, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 64_000) stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 8_000) stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({ addresses, ok: false, code: null, timedOut, stdout, stderr: `${stderr}${error.message}`, observed: 0, unknown: addresses.length, ingested: 0 });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const observed = (stdout.match(/\| observed \|/g) ?? []).length;
      const unknown = (stdout.match(/\| unknown \|/g) ?? []).length;
      const ingested = Number(/ingested\s+(\d+)\s+observation row/.exec(stdout)?.[1] ?? 0);
      resolvePromise({ addresses, ok: code === 0 && !timedOut, code, timedOut, stdout, stderr, observed, unknown, ingested });
    });
  });
}

async function mapLimit(items, limit, worker, onResult) {  const results = new Array(items.length);
  let next = 0;
  let completed = 0;
  async function lane() {
    for (;;) {
      const index = next;
      if (index >= items.length) return;
      next += 1;
      const result = await worker(items[index], index);
      results[index] = result;
      completed += 1;
      if (onResult) onResult(result, completed);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return results;
}

export async function runSweep(options, deps = {}) {
  const repoRoot = deps.repoRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const log = deps.log ?? console.log;
  const addressesPath = isAbsolute(options.addresses) ? options.addresses : resolve(repoRoot, options.addresses);
  const defaultAddressesPath = resolve(repoRoot, "docs/state/payee-collection.json");
  const useCleanPass = options.useCleanPass ?? (Boolean(options.requireCleanPass) || addressesPath === defaultAddressesPath);
  const resolved = resolveAddressSet({
    repoRoot,
    addressesPath,
    cleanPassDir: options.cleanPassDir ?? "docs/research",
    dailySweepDir: options.dailySweepDir ?? "docs/state",
    requireCleanPass: Boolean(options.requireCleanPass),
    useCleanPass,
  });
  const { payees } = resolved;
  if (payees.length === 0) throw new Error(`address set is empty: ${addressesPath}`);
  const all = payees.slice(options.offset, options.limit == null ? undefined : options.offset + options.limit);
  if (all.length === 0) throw new Error(`offset/limit selects no addresses (${payees.length} in set)`);
  const buyerClassFile = resolve(repoRoot, "docs/state/monitor-wallets.json");
  const buyerClasses = existsSync(buyerClassFile)
    ? readBuyerClassLabels(readFileSync(buyerClassFile, "utf8"))
    : null;
  const labelledBuyerWallets = buyerClasses
    ? all
        .map((address) => buyerClasses.addresses.get(canonicalPayee(address)))
        .filter(Boolean)
    : [];
  const buyerClassLabels = {
    file: "docs/state/monitor-wallets.json",
    present: Boolean(buyerClasses),
    schema: buyerClasses?.schema ?? null,
    measured_at: buyerClasses?.measured_at ?? null,
    selected: all.length,
    labelled: labelledBuyerWallets,
    unlabelled_count: all.length - labelledBuyerWallets.length,
    note:
      "buyer_class is provenance from a public source and date, not demand; monitor/test spend is shown beside demand and never summed into it",
  };
  const evmAddresses = all.filter(isEvmPayee);
  const nonEvmAddresses = all.filter((address) => !isEvmPayee(address));
  if (evmAddresses.length === 0) throw new Error(`no EVM addresses selected (${all.length} in scope, ${nonEvmAddresses.length} non-EVM)`);

  if (options.ingest) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error(
        "storage_not_configured: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for --ingest; nothing was collected",
      );
    }
  }

  const startedAt = new Date().toISOString();
  const input = resolved.input;
  const census = resolved.census;
  const nonEvmPlanned = options.skipNonEvm ? 0 : nonEvmAddresses.length;
  const solanaFirst = resolved.solanaFirst;
  log(
    `payee-collect-sweep: ${evmAddresses.length} EVM to collect / ${nonEvmAddresses.length} non-EVM ` +
      `${options.skipNonEvm ? "skipped (--skip-non-evm)" : "collected by the paced non-EVM collector"} ` +
      `(universe ${payees.length}${census ? ` · census ${census.file} +${census.additions_beyond_clean_pass} (${census.evm_additions_beyond_clean_pass} EVM / ${census.non_evm_additions_beyond_clean_pass} non-EVM)` : ""}` +
      `${solanaFirst ? ` · solana-first EVM ${solanaFirst.file} +${solanaFirst.additions_beyond_clean_census} (${solanaFirst.evm_payees} EVM)` : ""}` +
      `${input ? ` · input ${input.kind} ${input.file} date=${input.date} sha256=${input.sha256}` : ` · state file only ${options.addresses}`} · ` +
      `ingest=${options.ingest} · concurrency=${options.concurrency} · ` +
      `buyer-class labels ${buyerClassLabels.labelled.length}/${all.length} selected)`,
  );
  const results = await mapLimit(
    evmAddresses,
    options.concurrency,
    (address) =>
      runCollector({
        repoRoot,
        collector: options.collector,
        address,
        ingest: options.ingest,
        timeoutMs: options.timeoutMs,
      }),
    (result, completed) => {
      if (!result.ok || completed % 25 === 0 || completed === evmAddresses.length) {
        if (!result.ok) {
          log(
            `payee-collect-sweep: FAILED ${result.address} exit=${result.code ?? "spawn"}${result.timedOut ? " (timeout)" : ""} ` +
              `${result.stderr.trim().split("\n").slice(-1)[0] ?? ""}`.trim(),
          );
        } else {
          log(`payee-collect-sweep: ${completed}/${evmAddresses.length} processed`);
        }
      }
    },
  );
  const nonEvm = await runNonEvmCollector({
    repoRoot,
    collector: options.nonEvmCollector ?? "bin/payee-collect-non-evm.mjs",
    addresses: nonEvmPlanned === 0 ? [] : nonEvmAddresses,
    ingest: options.ingest,
    intervalMs: options.nonEvmIntervalMs ?? 1_000,
    timeoutMs: options.nonEvmTimeoutMs ?? 1_800_000,
  });
  if (nonEvmPlanned > 0) {
    log(
      `payee-collect-sweep: non-EVM ${nonEvm.ok ? "collected" : "FAILED"} exit=${nonEvm.code ?? "spawn"}${nonEvm.timedOut ? " (timeout)" : ""} ` +
        `· ${nonEvm.observed} observed · ${nonEvm.unknown} unknown · ${nonEvm.ingested} row(s) ingested`,
    );
  }
  const failures = results
    .filter((r) => !r.ok)
    .map((r) => ({
      address: r.address,
      exit_code: r.code,
      timed_out: r.timedOut,
      stderr: r.stderr.trim().slice(-600),
      stdout: r.stdout.trim().slice(-600),
    }));
  const nonEvmFailure = nonEvm.ok
    ? null
    : {
        addresses: nonEvm.addresses.length,
        exit_code: nonEvm.code,
        timed_out: nonEvm.timedOut,
        unknown: nonEvm.unknown,
        stderr: nonEvm.stderr.trim().slice(-600),
        stdout: nonEvm.stdout.trim().slice(-600),
      };
  const ingestedRows =
    results.reduce((sum, r) => sum + (r.ok ? r.ingested ?? 0 : 0), 0) + (nonEvm.ok ? nonEvm.ingested : 0);
  const report = {
    schema: "paystage-payee-collection-run/v1",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    buyer_class_labels: buyerClassLabels,
    input: input
      ? {
          kind: input.kind,
          file: input.file,
          date: input.date,
          at: input.at,
          sha256: input.sha256,
          rows: input.rows,
          complete: input.complete,
          evm_collected: payees.filter(isEvmPayee).length,
          non_evm_skipped: payees.filter((x) => !isEvmPayee(x)).length,
        }
      : null,
    address_set: {
      file: options.addresses,
      derived_from: input?.file ?? null,
      input_kind: input?.kind ?? "state",
      input_date: input?.date ?? null,
      input_at: input?.at ?? null,
      input_sha256: input?.sha256 ?? null,
      clean_pass_file: resolved.cleanPass?.file ?? null,
      clean_pass_at: resolved.cleanPass?.at ?? null,
      clean_pass_date: resolved.cleanPass?.date ?? null,
      clean_pass_sha256: resolved.cleanPass?.sha256 ?? null,
      clean_pass_rows: resolved.cleanPass?.rows ?? null,
      newest_daily_sweep: resolved.dailySweep ?? null,
      input_behind_daily_sweep: false,
      require_clean_pass: Boolean(options.requireCleanPass),
      use_clean_pass: useCleanPass,
      state_agrees_with_clean_pass: input ? resolved.stateAgrees : null,
      state_agrees_with_sources: input ? resolved.stateAgrees : null,
      census_file: census?.file ?? null,
      census_sha256: census?.sha256 ?? null,
      census_hosts_with_pay_to: census?.hosts_with_payTo ?? null,
      census_distinct_payees: census?.distinct_payees ?? null,
      census_additions: census?.additions_beyond_clean_pass ?? null,
      census_additions_evm: census?.evm_additions_beyond_clean_pass ?? null,
      census_additions_non_evm: census?.non_evm_additions_beyond_clean_pass ?? null,
      solana_first_evm_file: solanaFirst?.file ?? null,
      solana_first_evm_sha256: solanaFirst?.sha256 ?? null,
      solana_first_evm_measured_at: solanaFirst?.measured_at ?? null,
      solana_first_evm_payees: solanaFirst?.distinct_payees ?? null,
      solana_first_evm_additions: solanaFirst?.additions_beyond_clean_census ?? null,
      clean_pass_payees: resolved.derived ? resolved.derived.cleanPassPayees : null,
      total: payees.length,
      selected: all.length,
      selected_evm: evmAddresses.length,
      selected_non_evm: nonEvmAddresses.length,
      selected_non_evm_skipped: options.skipNonEvm ? nonEvmAddresses.length : 0,
      offset: options.offset,
      limit: options.limit,
    },
    universe: {
      total: payees.length,
      evm: payees.filter(isEvmPayee).length,
      non_evm: payees.filter((x) => !isEvmPayee(x)).length,
      evm_collected: evmAddresses.length,
      non_evm_skipped: options.skipNonEvm ? nonEvmAddresses.length : 0,
      zero_address_excluded: true,
    },
    scope: options.limit == null && options.offset === 0
      ? (nonEvmAddresses.length === 0 ? "full-universe" : options.skipNonEvm ? "full-evm-universe-non-evm-skipped" : "full-universe")
      : "sample",
    skipped_non_evm: options.skipNonEvm ? nonEvmAddresses.map((address) => ({ address, reason: "skipped_by_flag" })) : [],
    non_evm_collection: {
      ran: nonEvmPlanned > 0,
      addresses: nonEvm.addresses.length,
      observed: nonEvm.observed,
      unknown: nonEvm.unknown,
      ingested_rows: nonEvm.ok ? nonEvm.ingested : 0,
      interval_ms: options.nonEvmIntervalMs,
      failure: nonEvmFailure,
    },
    ingest: options.ingest,
    attempted: evmAddresses.length,
    succeeded: evmAddresses.length - failures.length,
    failed: failures.length + (nonEvmFailure ? 1 : 0),
    ingested_rows: ingestedRows,
    failures,
  };
  if (options.out) {
    const outPath = isAbsolute(options.out) ? options.out : resolve(repoRoot, options.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  }
  log(
    `payee-collect-sweep: ${report.succeeded}/${report.attempted} EVM address(es) collected` +
      `${input ? ` · input ${input.date} sha256=${input.sha256}` : ""}` +
      ` · ${payees.filter(isEvmPayee).length} EVM / ${payees.filter((x) => !isEvmPayee(x)).length} non-EVM` +
      `${nonEvmPlanned > 0 ? ` (${nonEvm.observed} observed, ${nonEvm.unknown} unknown)` : " skipped"}` +
      `${options.ingest ? `, ${ingestedRows} observation row(s) ingested` : ""}` +
      `, ${report.failed} failed`,
  );
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = parseSweepArgs();
  } catch (error) {
    console.error(`payee-collect-sweep: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
  if (options.help) {
    console.log(
      "usage: payee-collect-sweep.mjs [--ingest] [--require-clean-pass] [--check-input] [--skip-non-evm]\\n" +
        "                              [--clean-pass-dir docs/research] [--daily-sweep-dir docs/state]\\n" +
        "                              [--addresses <file>] [--limit N] [--offset N]\\n" +
        "                              [--concurrency N] [--collector <file>] [--out <report.json>]\\n" +
        "  --ingest             POST each address's observations to payee_observations (needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)\\n" +
        "  --require-clean-pass fail closed when no newest complete clean pass is present or it is behind the newest daily sweep\\n" +
        "  --check-input        check only: fail when no clean pass is newer than the latest daily host sweep\\n" +
        "  --skip-non-evm       collect EVM payees only; Solana/Stellar are labelled skipped instead of collected",
    );
    process.exit(0);
  }
  if (options.checkInput) {
    try {
      const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
      const cleanPass = findNewestCleanPass(repoRoot, options.cleanPassDir, options.dailySweepDir);
      const dailySweep = findNewestDailySweep(repoRoot, options.dailySweepDir);
      const result = evaluateInputFreshness({ cleanPass, dailySweep, cleanPassDir: options.cleanPassDir });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else if (result.ok) {
        console.log(
          `payee-collect-sweep: input current — clean pass ${result.clean_pass.file}@${result.clean_pass.date} ` +
            `sha256=${result.clean_pass.sha256}` +
            `${result.newest_daily_sweep ? ` · newest daily sweep ${result.newest_daily_sweep.file}@${result.newest_daily_sweep.date}` : " · no daily sweep file present"}`,
        );
      } else {
        for (const problem of result.problems) console.error(`  FAIL  ${problem}`);
        console.error(`\npayee-collect-sweep: input check failed (${result.problems.length} problem(s))`);
      }
      process.exit(result.ok ? 0 : 1);
    } catch (error) {
      console.error(`payee-collect-sweep: ${error instanceof Error ? error.message : error}`);
      process.exit(2);
    }
  }
  try {
    const report = await runSweep(options);
    process.exit(report.failed === 0 ? 0 : 1);
  } catch (error) {
    console.error(`payee-collect-sweep: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

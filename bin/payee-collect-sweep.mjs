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
 * Non-EVM payees (Solana/other) are part of the recorded universe and are labelled
 * `skipped_non_evm` in the report because this collector's chain readers are Base EVM only. They are
 * never silently dropped.
 *
 * Reads the address set, invokes `bin/payee-collect.mjs` for each EVM address with bounded
 * concurrency, and — with `--ingest` — writes rows carrying `observed_at` to `payee_observations`.
 * The store-level `last_collected_at` is the newest `observed_at` across those rows; this script
 * does not invent a second clock.
 *
 * A run is successful only when every EVM address produced observations and, with `--ingest`, every
 * ingest was accepted. A partial run exits 1 and names each failed address; it never reports a
 * partial sweep as complete.
 *
 * Exit codes: 0 all EVM addresses collected · 1 at least one address failed · 2 bad usage, unreadable
 * address set, missing clean pass when required, or missing store credentials when `--ingest` was
 * requested · 64 usage.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const EVM_CASE_INSENSITIVE_RE = /^0x[0-9a-f]{40}$/i;
const OTHER_PAYEE_RE = /^[A-Za-z0-9]{20,128}$/;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const CLEAN_PASS_RE = /(?:^|-)fresh-host-sweep-\d{4}-\d{2}-\d{2}\.json$/;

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
    addresses: argValue("--addresses", "docs/state/payee-collection.json"),
    cleanPassDir: argValue("--clean-pass-dir", "docs/research"),
    collector: argValue("--collector", "bin/payee-collect.mjs"),
    out: argValue("--out"),
    concurrency: numberArg("--concurrency", 4, { min: 1 }),
    limit: numberArg("--limit", null, { min: 1 }),
    offset: numberArg("--offset", 0, { min: 0 }),
    timeoutMs: numberArg("--timeout-ms", 180_000, { min: 1 }),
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

/** Find the newest complete clean pass under `<repoRoot>/<dir>` by its `at` date. */
export function findNewestCleanPass(repoRoot, dir = "docs/research") {
  const base = isAbsolute(dir) ? dir : resolve(repoRoot, dir);
  if (!existsSync(base)) return null;
  const candidates = [];
  for (const name of readdirSync(base).sort()) {
    if (!CLEAN_PASS_RE.test(name)) continue;
    const absPath = join(base, name);
    const text = readFileSync(absPath, "utf8");
    let data;
    try { data = JSON.parse(text); }
    catch (error) { throw new Error(`${name} is not valid JSON: ${error instanceof Error ? error.message : error}`); }
    if (!Number.isFinite(Date.parse(data?.at))) throw new Error(`${name} has no parseable at date`);
    candidates.push({ file: `${dir.replace(/\/+$/, "")}/${name}`, absPath, at: data.at, text, data });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const atDiff = Date.parse(b.at) - Date.parse(a.at);
    return atDiff !== 0 ? atDiff : b.file.localeCompare(a.file);
  });
  return candidates[0];
}

export function resolveAddressSet({ repoRoot, addressesPath, cleanPassDir = "docs/research", requireCleanPass = false, useCleanPass = true }) {
  if (!existsSync(addressesPath)) throw new Error(`address set not found: ${addressesPath}`);
  const stateRel = relative(repoRoot, addressesPath).split(sep).join("/") || addressesPath;
  const stateSet = readAddressSet(readFileSync(addressesPath, "utf8"), stateRel);
  if (!useCleanPass) {
    return {
      payees: stateSet.payees,
      metadata: stateSet.metadata,
      statePayees: stateSet.payees,
      cleanPass: null,
      derived: null,
    };
  }
  const cleanPass = findNewestCleanPass(repoRoot, cleanPassDir);
  if (!cleanPass) {
    if (requireCleanPass) throw new Error(`no clean pass found under ${cleanPassDir} (*-fresh-host-sweep-*.json); --require-clean-pass refuses a stale list`);
    return {
      payees: stateSet.payees,
      metadata: stateSet.metadata,
      statePayees: stateSet.payees,
      cleanPass: null,
      derived: null,
    };
  }
  const derived = derivePayeesFromCleanPass(cleanPass.data);
  const stateAgrees = derived.payees.length === stateSet.payees.length &&
    derived.payees.every((address, index) => address === stateSet.payees[index]);
  return {
    payees: derived.payees,
    metadata: stateSet.metadata,
    statePayees: stateSet.payees,
    cleanPass: { file: cleanPass.file, at: cleanPass.data.at, rows: cleanPass.data.rows.length, complete: cleanPass.data.complete },
    derived,
    stateAgrees,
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

async function mapLimit(items, limit, worker, onResult) {
  const results = new Array(items.length);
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
    requireCleanPass: Boolean(options.requireCleanPass),
    useCleanPass,
  });
  const { payees } = resolved;
  if (payees.length === 0) throw new Error(`address set is empty: ${addressesPath}`);
  const all = payees.slice(options.offset, options.limit == null ? undefined : options.offset + options.limit);
  if (all.length === 0) throw new Error(`offset/limit selects no addresses (${payees.length} in set)`);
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
  log(
    `payee-collect-sweep: ${evmAddresses.length} EVM address(es) from ${options.addresses} ` +
      `(universe ${payees.length}${resolved.cleanPass ? ` · clean pass ${resolved.cleanPass.file}@${resolved.cleanPass.at}` : " · state file only"} · ` +
      `non-EVM skipped ${nonEvmAddresses.length} · ingest=${options.ingest} · concurrency=${options.concurrency})`,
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
  const failures = results
    .filter((r) => !r.ok)
    .map((r) => ({
      address: r.address,
      exit_code: r.code,
      timed_out: r.timedOut,
      stderr: r.stderr.trim().slice(-600),
      stdout: r.stdout.trim().slice(-600),
    }));
  const ingestedRows = results.reduce((sum, r) => sum + (r.ok ? r.ingested ?? 0 : 0), 0);
  const report = {
    schema: "paystage-payee-collection-run/v1",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    address_set: {
      file: options.addresses,
      derived_from: resolved.cleanPass?.file ?? null,
      clean_pass_at: resolved.cleanPass?.at ?? null,
      clean_pass_rows: resolved.cleanPass?.rows ?? null,
      require_clean_pass: Boolean(options.requireCleanPass),
      use_clean_pass: useCleanPass,
      state_agrees_with_clean_pass: resolved.cleanPass ? resolved.stateAgrees : null,
      total: payees.length,
      selected: all.length,
      selected_evm: evmAddresses.length,
      selected_non_evm_skipped: nonEvmAddresses.length,
      offset: options.offset,
      limit: options.limit,
    },
    universe: {
      total: payees.length,
      evm: payees.filter(isEvmPayee).length,
      non_evm: payees.filter((x) => !isEvmPayee(x)).length,
      zero_address_excluded: true,
    },
    scope: options.limit == null && options.offset === 0
      ? (nonEvmAddresses.length === 0 ? "full-universe" : "full-evm-universe-non-evm-skipped")
      : "sample",
    skipped_non_evm: nonEvmAddresses.map((address) => ({ address, reason: "unsupported_non_evm" })),
    ingest: options.ingest,
    attempted: evmAddresses.length,
    succeeded: evmAddresses.length - failures.length,
    failed: failures.length,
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
      `${options.ingest ? `, ${ingestedRows} observation row(s) ingested` : ""}` +
      `, ${report.failed} failed` +
      `${nonEvmAddresses.length > 0 ? `, ${nonEvmAddresses.length} non-EVM skipped (labelled)` : ""}`,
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
      "usage: payee-collect-sweep.mjs [--ingest] [--require-clean-pass] [--clean-pass-dir docs/research]\\n" +
        "                              [--addresses <file>] [--limit N] [--offset N]\\n" +
        "                              [--concurrency N] [--collector <file>] [--out <report.json>]\\n" +
        "  --ingest             POST each address's observations to payee_observations (needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)\\n" +
        "  --require-clean-pass fail closed when no newest complete clean pass is present for the daily re-derive",
    );
    process.exit(0);
  }
  try {
    const report = await runSweep(options);
    process.exit(report.failed === 0 ? 0 : 1);
  } catch (error) {
    console.error(`payee-collect-sweep: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

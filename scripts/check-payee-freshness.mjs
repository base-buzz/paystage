#!/usr/bin/env node
/**
 * Fail when the payee-observation store is stale or a sampled payee has zero rows (#1361).
 *
 *   node scripts/check-payee-freshness.mjs
 *   node scripts/check-payee-freshness.mjs --base-url https://api.paystage.xyz --sample 5
 *   node scripts/check-payee-freshness.mjs --address 0x… --now 2026-12-16T00:00:00.000Z --json
 *
 * Reads the committed address set (`docs/state/payee-collection.json`), samples it deterministically,
 * and asks `GET /wallets/<address>` for each sampled payee. It fails (exit 1) when:
 *
 *   1. the response does not carry the store-level `last_collected_at` + `observation_count` fields;
 *   2. `last_collected_at` is missing/null (never collected), unparseable, or older than `--max-age-hours`
 *      (default 48h, measured against `--now` or the system clock);
 *   3. sampled addresses disagree about `last_collected_at` — that means it is not store-level;
 *   4. a sampled payee has `observation_count === 0` (or an empty `observations` array) after a run;
 *   5. a sampled address's newest `observations[].observed_at` is missing/unparseable or older than
 *      `--max-age-hours`, even when the store-wide `last_collected_at` is fresh (#1694);
 *   6. the route or store could not be read (non-200 / invalid JSON);
 *   7. the store's distinct address coverage is below all EVM payees in the committed set (#1553), or the
 *      store coverage cannot be read (live Supabase REST via `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`,
 *      or a `--coverage-json` fixture for offline checks). A check that cannot see coverage is not a pass.
 *
 * Exit 0 fresh and fully covered · 1 stale/zero/missing/unreadable/below-coverage · 2 bad usage or unreadable address set.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const EVM_CASE_INSENSITIVE_RE = /^0x[0-9a-f]{40}$/i;
const OTHER_PAYEE_RE = /^(?:nano_[13][0-9a-z]{59}|[A-Za-z0-9]{20,128})$/;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

export function parseFreshnessArgs(argv = process.argv.slice(2)) {
  const argValue = (name, fallback = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  const addresses = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--address" && argv[i + 1]) {
      const raw = argv[i + 1].trim();
      // EVM addresses are case-insensitive and the store keys them lower-cased; Solana base58 and
      // Stellar G… keys are case-sensitive, so lower-casing them changes the address (#1734).
      addresses.push(EVM_CASE_INSENSITIVE_RE.test(raw) ? raw.toLowerCase() : raw);
      i += 1;
    }
  }
  const numberArg = (name, fallback, { min = 0 } = {}) => {
    const raw = argValue(name);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min) throw new Error(`${name} must be a number >= ${min}, got ${raw}`);
    return n;
  };
  const nowRaw = argValue("--now");
  const now = nowRaw ? new Date(nowRaw) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`--now is not a valid ISO date: ${nowRaw}`);
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    json: argv.includes("--json"),
    baseUrl: (argValue("--base-url", "https://api.paystage.xyz")).replace(/\/+$/, ""),
    addressesFile: argValue("--addresses", "docs/state/payee-collection.json"),
    coverageJson: argValue("--coverage-json"),
    sample: numberArg("--sample", 5, { min: 1 }),
    maxAgeHours: numberArg("--max-age-hours", 48, { min: 0 }),
    timeoutMs: numberArg("--timeout-ms", 20_000, { min: 1 }),
    now,
    addresses,
  };
}

export function readPayeeSet(text, source = "address set") {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const list = Array.isArray(data) ? data : (data?.payees ?? data?.addresses);
  if (!Array.isArray(list)) throw new Error(`${source} must carry a payees[] array`);
  const evm = [];
  const nonEvm = [];
  const invalid = [];
  for (const raw of list) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) continue;
    if (EVM_CASE_INSENSITIVE_RE.test(trimmed)) {
      const lower = trimmed.toLowerCase();
      if (lower === ZERO_ADDRESS) throw new Error(`${source}: zero address is not a payee`);
      evm.push(lower);
    } else if (OTHER_PAYEE_RE.test(trimmed)) {
      nonEvm.push(trimmed);
    } else {
      invalid.push(trimmed);
    }
  }
  if (invalid.length > 0) throw new Error(`${source} contains invalid address: ${invalid[0]}`);
  return { evm: [...new Set(evm)], nonEvm: [...new Set(nonEvm)] };
}

export function readPayeeAddresses(text, source = "address set") {
  return readPayeeSet(text, source).evm;
}

/**
 * Summarise the store rows the coverage check reads (#1553). Pure: the route passes REST rows, fixtures pass
 * the same shape. Duplicate rows are counted, not silently collapsed, because five duplicated addresses are
 * part of the real day's 16,020 rows and are explained on `/wallets`.
 */
export function summariseStoreRows(rows) {
  if (!Array.isArray(rows)) throw new Error("store rows are not an array");
  const addresses = new Set();
  const sources = new Set();
  const groups = new Map();
  let nullValues = 0;
  let firstObservedAt = null;
  let lastObservedAt = null;
  for (const row of rows) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error("store row is not an object");
    const address = typeof row.address === "string" ? row.address.toLowerCase() : "";
    const source = typeof row.source === "string" ? row.source : "";
    const field = typeof row.field === "string" ? row.field : "";
    const observedAt = typeof row.observed_at === "string" ? row.observed_at : "";
    if (!address || !source || !field || !observedAt) nullValues += 1;
    if (address) addresses.add(address);
    if (source) sources.add(source);
    if (observedAt) {
      if (firstObservedAt === null || Date.parse(observedAt) < Date.parse(firstObservedAt)) firstObservedAt = observedAt;
      if (lastObservedAt === null || Date.parse(observedAt) > Date.parse(lastObservedAt)) lastObservedAt = observedAt;
    }
    const key = `${address}|${source}|${field}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const duplicateGroups = [...groups.values()].filter((count) => count > 1);
  return {
    rows: rows.length,
    addresses: addresses.size,
    address_list: [...addresses].sort(),
    sources: [...sources].sort(),
    source_count: sources.size,
    first_observed_at: firstObservedAt,
    last_observed_at: lastObservedAt,
    null_values: nullValues,
    duplicate_groups: duplicateGroups.length,
    duplicate_extra_rows: duplicateGroups.reduce((sum, count) => sum + count - 1, 0),
  };
}

/** Read a coverage summary from a JSON fixture (a bare summary or a state file's `store_coverage`). */
export function readCoverageSummary(text, source = "coverage") {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const coverage = data?.store_coverage ?? data;
  const covered = Number(coverage?.distinct_addresses ?? coverage?.addresses ?? coverage?.evm_payees_covered);
  if (!Number.isInteger(covered) || covered < 0) {
    throw new Error(`${source} has no non-negative integer address coverage`);
  }
  const sources = Array.isArray(coverage.sources)
    ? coverage.sources.map(String)
    : Array.isArray(coverage.per_source)
      ? coverage.per_source.map((entry) => String(entry?.source ?? "")).filter(Boolean)
      : null;
  const sourceCount = Number.isInteger(coverage.source_count)
    ? coverage.source_count
    : Array.isArray(sources)
      ? sources.length
      : Number.isInteger(coverage.sources)
        ? coverage.sources
        : null;
  const rows = Number.isInteger(coverage.rows) ? coverage.rows : null;
  return {
    rows,
    addresses: covered,
    distinct_addresses: covered,
    ...(sources ? { sources, source_count: sourceCount } : { source_count: sourceCount }),
    first_observed_at: coverage.first_observed_at ?? coverage.observed_at?.from ?? null,
    last_observed_at: coverage.last_observed_at ?? coverage.observed_at?.to ?? null,
    null_values: Number.isInteger(coverage.null_values) ? coverage.null_values : 0,
    duplicate_groups: Number.isInteger(coverage.duplicate_groups)
      ? coverage.duplicate_groups
      : Number.isInteger(coverage.duplicates?.duplicate_groups)
        ? coverage.duplicates.duplicate_groups
        : null,
    duplicate_extra_rows: Number.isInteger(coverage.duplicate_extra_rows)
      ? coverage.duplicate_extra_rows
      : Number.isInteger(coverage.duplicates?.extra_rows)
        ? coverage.duplicates.extra_rows
        : null,
  };
}

/** Read every `payee_observations` row from Supabase REST and summarise coverage (#1553). */
export async function readStoreCoverageFromRest({
  supabaseUrl,
  serviceKey,
  fetchImpl = fetch,
  pageSize = 1000,
  timeoutMs = 30_000,
}) {
  if (!supabaseUrl || !serviceKey) throw new Error("store coverage needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  const endpoint = `${String(supabaseUrl).replace(/\/+$/, "")}/rest/v1/payee_observations`;
  const rows = [];
  for (let page = 0; page < 200; page += 1) {
    const offset = rows.length;
    const res = await fetchImpl(
      `${endpoint}?select=address,source,field,observed_at&order=id.asc&limit=${pageSize}&offset=${offset}`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!res.ok) throw new Error(`store coverage read failed (HTTP ${res.status})`);
    const batch = await res.json();
    if (!Array.isArray(batch)) throw new Error("store coverage read returned a non-array body");
    rows.push(...batch);
    if (batch.length < pageSize) return summariseStoreRows(rows);
  }
  throw new Error("store coverage read exceeded 200 pages");
}

/** Fail when the store's distinct address coverage is below every EVM payee in the committed set (#1553). */
export function evaluateCoverage({ coverage, universe, expectedEvmAddresses = null }) {
  const problems = [];
  const expectedEvm = Number(universe?.evm);
  if (!Number.isInteger(expectedEvm) || expectedEvm <= 0) {
    problems.push("coverage cannot be checked: the address set has no EVM payee count");
  }
  const covered = Number(coverage?.distinct_addresses ?? coverage?.addresses);
  if (!Number.isInteger(covered) || covered < 0) {
    problems.push("store coverage has no non-negative integer address count");
  } else if (Number.isInteger(expectedEvm) && expectedEvm > 0 && covered < expectedEvm) {
    problems.push(`store coverage covers ${covered} addresses, below all ${expectedEvm} EVM payees`);
  }
  if (Array.isArray(coverage?.address_list) && Array.isArray(expectedEvmAddresses)) {
    const present = new Set(coverage.address_list.map((address) => String(address).toLowerCase()));
    const missing = expectedEvmAddresses.filter((address) => !present.has(String(address).toLowerCase()));
    if (missing.length > 0) {
      problems.push(`store coverage is missing ${missing.length} EVM payee(s), first: ${missing[0]}`);
    }
  }
  if (Number(coverage?.null_values) > 0) {
    problems.push(`store coverage has ${Number(coverage.null_values)} observation row(s) with a null field`);
  }
  return {
    ok: problems.length === 0,
    covered_addresses: Number.isInteger(covered) ? covered : null,
    expected_evm_payees: Number.isInteger(expectedEvm) ? expectedEvm : null,
    problems,
  };
}

/** Deterministic spread across the sorted set; the first and last addresses are always included. */
export function sampleAddresses(payees, count) {
  const sorted = [...new Set(payees)].sort();
  if (sorted.length === 0 || count <= 0) return [];
  if (sorted.length <= count) return sorted;
  if (count === 1) return [sorted[0]];
  const picked = new Set();
  for (let i = 0; i < count; i += 1) {
    picked.add(sorted[Math.round((i * (sorted.length - 1)) / (count - 1))]);
  }
  return [...picked];
}

async function probeOne(baseUrl, address, timeoutMs) {
  const url = `${baseUrl}/wallets/${address}`;
  let res;
  try {
    res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { address, url, error: `fetch failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!res.ok) return { address, url, error: `HTTP ${res.status}` };
  let body;
  try {
    body = await res.json();
  } catch {
    return { address, url, error: "response is not valid JSON" };
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { address, url, error: "response is not a JSON object" };
  }
  return { address, url, body };
}

/** Return the newest valid `observed_at` among one address's observation rows. */
export function newestObservedAt(observations) {
  let newestRaw = null;
  let newestMs = -Infinity;
  for (const observation of observations) {
    if (observation === null || typeof observation !== "object") continue;
    const raw = observation.observed_at;
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    if (ms > newestMs) {
      newestMs = ms;
      newestRaw = raw;
    }
  }
  return newestRaw;
}

/**
 * Pure evaluation over probe results, exported so fixtures can exercise every failure mode without a socket.
 */
export function evaluateFreshness({ probes, now, maxAgeHours = 48 }) {
  const problems = [];
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const timestamps = new Set();
  const perAddress = [];
  let validTimestamp = null;

  for (const probe of probes) {
    if (probe.error) {
      problems.push(`${probe.address}: ${probe.error}`);
      perAddress.push({ address: probe.address, newest_observed_at: null, age_hours: null });
      continue;
    }
    const body = probe.body;
    const last = body.last_collected_at;
    if (typeof last !== "string" || last.trim() === "") {
      problems.push(`${probe.address}: last_collected_at is missing or null (store has never been collected)`);
    } else if (!Number.isFinite(Date.parse(last))) {
      problems.push(`${probe.address}: last_collected_at is not a valid date: ${String(last)}`);
    } else {
      timestamps.add(new Date(last).toISOString());
      validTimestamp = last;
    }
    const count = body.observation_count;
    if (!Number.isInteger(count) || count < 0) {
      problems.push(`${probe.address}: observation_count is missing or not a non-negative integer`);
    } else if (count === 0) {
      problems.push(`${probe.address}: zero observations after a run (observation_count=0)`);
    }
    if (Array.isArray(body.observations) && body.observations.length !== count) {
      problems.push(
        `${probe.address}: observation_count=${String(count)} disagrees with observations.length=${body.observations.length}`,
      );
    } else if (!Array.isArray(body.observations) && count > 0) {
      problems.push(`${probe.address}: observations array is missing`);
    } else if (Array.isArray(body.observations) && body.observations.length === 0 && count > 0) {
      problems.push(`${probe.address}: zero observations after a run (observations=[])`);
    }

    let newestObserved = null;
    let observedAgeHours = null;
    if (Array.isArray(body.observations) && body.observations.length > 0) {
      newestObserved = newestObservedAt(body.observations);
      if (newestObserved === null) {
        problems.push(`${probe.address}: observations carry no valid observed_at timestamp`);
      } else {
        observedAgeHours = (nowMs - Date.parse(newestObserved)) / 3_600_000;
        if (!Number.isFinite(observedAgeHours)) {
          problems.push(`${probe.address}: newest observed_at could not be compared to now: ${String(newestObserved)}`);
        } else if (observedAgeHours > maxAgeHours) {
          problems.push(
            `${probe.address}: newest observed_at ${new Date(newestObserved).toISOString()} is ${observedAgeHours.toFixed(1)}h old — older than the ${maxAgeHours}h limit`,
          );
        }
      }
    }
    perAddress.push({
      address: probe.address,
      newest_observed_at: newestObserved,
      age_hours: observedAgeHours,
    });
  }

  if (timestamps.size > 1) {
    problems.push(
      `last_collected_at is not store-level: sampled addresses returned ${timestamps.size} different timestamps (${[...timestamps].join(", ")})`,
    );
  }

  let ageHours = null;
  if (timestamps.size >= 1) {
    const newest = [...timestamps].sort().at(-1);
    ageHours = (nowMs - Date.parse(newest)) / 3_600_000;
    if (!Number.isFinite(ageHours)) {
      problems.push(`last_collected_at could not be compared to now: ${newest}`);
    } else if (ageHours > maxAgeHours) {
      problems.push(
        `last_collected_at ${newest} is ${ageHours.toFixed(1)}h old — older than the ${maxAgeHours}h limit`,
      );
    }
  }

  const observedTimestamp = perAddress
    .map((entry) => entry.newest_observed_at)
    .filter((value) => typeof value === "string" && Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

  return {
    ok: problems.length === 0,
    last_collected_at: validTimestamp,
    age_hours: ageHours,
    oldest_address_newest_observed_at: observedTimestamp,
    sampled: probes.length,
    addresses: perAddress,
    problems,
  };
}

export async function checkFreshness(options) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const setPath = isAbsolute(options.addressesFile)
    ? options.addressesFile
    : resolve(repoRoot, options.addressesFile);
  let universe = null;
  let expectedEvmAddresses = [];
  let set = null;
  if (existsSync(setPath)) {
    set = readPayeeSet(readFileSync(setPath, "utf8"), setPath);
    universe = { total: set.evm.length + set.nonEvm.length, evm: set.evm.length, non_evm_skipped: set.nonEvm.length };
    expectedEvmAddresses = set.evm;
  }
  const addresses = options.addresses.length > 0
    ? options.addresses
    : (() => {
        const path = isAbsolute(options.addressesFile)
          ? options.addressesFile
          : resolve(repoRoot, options.addressesFile);
        if (!existsSync(path)) throw new Error(`address set not found: ${path}`);
        const set = readPayeeSet(readFileSync(path, "utf8"), path);
        universe = { total: set.evm.length + set.nonEvm.length, evm: set.evm.length, non_evm: set.nonEvm.length };
        // #1734: the non-EVM payees are collected too, so they belong in the sample. One shared
        // sample over the whole universe keeps the first/last spread spanning both address families.
        return sampleAddresses([...set.evm, ...set.nonEvm], options.sample);
      })();
  const invalid = addresses.filter((a) => !EVM_ADDRESS_RE.test(a) && !OTHER_PAYEE_RE.test(a));
  if (invalid.length > 0) throw new Error(`invalid --address: ${invalid[0]}`);
  if (addresses.length === 0) throw new Error("no addresses to sample");

  const probes = [];
  for (const address of addresses) {
    probes.push(await probeOne(options.baseUrl, address, options.timeoutMs));
  }
  const evaluation = evaluateFreshness({ probes, now: options.now, maxAgeHours: options.maxAgeHours });

  let coverage = null;
  let coverageEvaluation;
  try {
    if (options.coverageJson) {
      const coveragePath = isAbsolute(options.coverageJson)
        ? options.coverageJson
        : resolve(repoRoot, options.coverageJson);
      if (!existsSync(coveragePath)) throw new Error(`coverage file not found: ${coveragePath}`);
      coverage = readCoverageSummary(readFileSync(coveragePath, "utf8"), coveragePath);
    } else if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      coverage = await readStoreCoverageFromRest({
        supabaseUrl: process.env.SUPABASE_URL,
        serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        fetchImpl: options.fetchImpl,
      });
    } else {
      throw new Error("coverage not checked: set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY or pass --coverage-json");
    }
    coverageEvaluation = evaluateCoverage({ coverage, universe, expectedEvmAddresses });
  } catch (error) {
    coverageEvaluation = {
      ok: false,
      covered_addresses: null,
      expected_evm_payees: universe?.evm ?? null,
      problems: [error instanceof Error ? error.message : String(error)],
    };
  }
  const { address_list: _addressList, ...coverageSummary } = coverage ?? {};
  const problems = [...evaluation.problems, ...coverageEvaluation.problems];
  return {
    schema: "paystage-payee-freshness/v1",
    checked_at: (options.now instanceof Date ? options.now : new Date(options.now)).toISOString(),
    base_url: options.baseUrl,
    max_age_hours: options.maxAgeHours,
    universe,
    sample: { count: addresses.length, label: options.addresses.length > 0 ? "explicit-addresses" : "all-chains-sample" },
    addresses: addresses.map((address, index) => ({
      address,
      url: probes[index]?.url ?? null,
      last_collected_at: probes[index]?.body?.last_collected_at ?? null,
      newest_observed_at: evaluation.addresses[index]?.newest_observed_at ?? null,
      observation_count: probes[index]?.body?.observation_count ?? null,
      error: probes[index]?.error ?? null,
    })),
    ...evaluation,
    coverage: coverage ? coverageSummary : null,
    coverage_check: coverageEvaluation,
    problems,
    ok: evaluation.ok && coverageEvaluation.ok,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = parseFreshnessArgs();
  } catch (error) {
    console.error(`check-payee-freshness: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
  if (options.help) {
    console.log(
      "usage: check-payee-freshness.mjs [--base-url URL] [--addresses FILE | --address 0x… ...]\n" +
        "                                 [--coverage-json FILE] [--sample N] [--max-age-hours 48] [--now ISO] [--json]\n" +
        "  Fails when last_collected_at is missing, older than 48h, not store-level, a sampled payee has zero rows,\n" +
        "  a sampled address's newest observed_at is older than 48h, or store coverage is below all EVM payees.\n" +
        "  Coverage is read live from Supabase REST under SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, or from\n" +
        "  --coverage-json for an offline check.",
    );
    process.exit(0);
  }
  try {
    const report = await checkFreshness(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else if (report.ok) {
      console.log(
        `check-payee-freshness: ok — last_collected_at=${report.last_collected_at} ` +
          `(${report.age_hours.toFixed(1)}h old, limit ${report.max_age_hours}h) · ` +
          `oldest_address_newest_observed_at=${report.oldest_address_newest_observed_at} · ` +
          `${report.sampled} sampled payee(s) with observations · ` +
          `coverage ${report.coverage_check.covered_addresses}/${report.coverage_check.expected_evm_payees} EVM payees`,
      );
    } else {
      for (const problem of report.problems) console.error(`  FAIL  ${problem}`);
      console.error(`\ncheck-payee-freshness: ${report.problems.length} problem(s)`);
    }
    process.exit(report.ok ? 0 : 1);
  } catch (error) {
    console.error(`check-payee-freshness: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

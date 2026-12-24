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
 *   6. the route or store could not be read (non-200 / invalid JSON).
 *
 * Exit 0 fresh · 1 stale/zero/missing/unreadable response · 2 bad usage or unreadable address set.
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
  let universe = null;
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
      "usage: check-payee-freshness.mjs [--base-url URL] [--addresses FILE | --address 0x… ...]\\n" +
        "                                 [--sample N] [--max-age-hours 48] [--now ISO] [--json]\\n" +
        "  Fails when last_collected_at is missing, older than 48h, not store-level, a sampled payee has zero rows,\n" +
        "  or a sampled address's newest observed_at is older than 48h.",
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
          `${report.sampled} sampled payee(s) with observations`,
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

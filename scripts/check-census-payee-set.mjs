#!/usr/bin/env node
/**
 * #1626 — fail when the census `payTo` and the committed payee set disagree on a host.
 *
 *   node scripts/check-census-payee-set.mjs
 *   node scripts/check-census-payee-set.mjs --json
 *   node scripts/check-census-payee-set.mjs --census <snapshot> --payees <set> --additions <file> --uncovered <file>
 *
 * Every host row carrying a `payTo` in `docs/state/census-payto-*.json` must have that address in
 * `docs/state/payee-collection.json` (`payees`). A host whose census payTo is missing from the set,
 * an invalid/zero payTo, or two conflicting census payTo values for one host all fail. When passed,
 * the 427-addition list must only name addresses in the set, and the 441 uncovered merged hosts
 * must each carry a parseable `payee_probe_date`.
 *
 * Exit 0 agree · 1 disagreement/unverifiable record · 2 unreadable input or bad usage.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canonicalPayee, isEvmPayee, isValidPayee } from "../bin/payee-collect-sweep.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseCheckArgs(argv = process.argv.slice(2)) {
  const argValue = (name, fallback = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    json: argv.includes("--json"),
    census: argValue("--census", "docs/state/census-payto-2026-12-18.json"),
    payees: argValue("--payees", "docs/state/payee-collection.json"),
    additions: argValue("--additions", "docs/state/payee-collection-additions-2026-12-18.json"),
    uncovered: argValue("--uncovered", "docs/state/merged-hosts-uncovered-2026-12-18.json"),
  };
}

/** Pure evaluation over the committed snapshots, exported for fixtures. */
export function evaluateCensusPayeeSet({ census, payeeSet, additions = null, uncovered = null }) {
  const problems = [];
  if (!census || typeof census !== "object" || !Array.isArray(census.rows)) {
    return { ok: false, problems: ["census payTo snapshot has no rows[] array"], checked: null };
  }
  if (!payeeSet || typeof payeeSet !== "object" || !Array.isArray(payeeSet.payees)) {
    return { ok: false, problems: ["payee set has no payees[] array"], checked: null };
  }

  const payees = new Map();
  for (const raw of payeeSet.payees) {
    const value = canonicalPayee(raw);
    if (!value || !isValidPayee(value)) {
      problems.push(`payee set contains invalid address ${JSON.stringify(raw)}`);
      continue;
    }
    if (value === ZERO_ADDRESS) {
      problems.push("payee set contains the zero address");
      continue;
    }
    payees.set(value.toLowerCase(), value);
  }
  const evmCount = [...payees.values()].filter(isEvmPayee).length;
  if (payeeSet.counts && Number.isInteger(payeeSet.counts.total) && payeeSet.counts.total !== payees.size) {
    problems.push(`payee set counts.total=${payeeSet.counts.total} disagrees with payees[] length ${payees.size}`);
  }
  if (payeeSet.counts && Number.isInteger(payeeSet.counts.evm) && payeeSet.counts.evm !== evmCount) {
    problems.push(`payee set counts.evm=${payeeSet.counts.evm} disagrees with ${evmCount} EVM addresses`);
  }

  const hosts = new Set();
  const seenHostPayTo = new Map();
  const censusAddresses = new Set();
  let rowsChecked = 0;
  for (const row of census.rows) {
    const host = String(row?.host ?? "").trim();
    const raw = String(row?.payTo ?? "").trim();
    if (!host || !raw) continue;
    rowsChecked += 1;
    hosts.add(host.toLowerCase());
    const value = canonicalPayee(raw);
    if (!value || !isValidPayee(value)) {
      problems.push(`census host ${host}: invalid payTo ${JSON.stringify(raw)}`);
      continue;
    }
    if (value === ZERO_ADDRESS) {
      problems.push(`census host ${host}: zero payTo ${value} is not a payee`);
      continue;
    }
    censusAddresses.add(value.toLowerCase());
    const prior = seenHostPayTo.get(host.toLowerCase());
    if (prior !== undefined && prior !== value.toLowerCase()) {
      problems.push(`census host ${host}: conflicting payTo values ${prior} and ${value.toLowerCase()}`);
    } else {
      seenHostPayTo.set(host.toLowerCase(), value.toLowerCase());
    }
    if (!payees.has(value.toLowerCase())) {
      problems.push(`census host ${host}: census payTo ${value} is not in the payee set`);
    }
  }

  const checked = {
    census_file: census.file ?? null,
    payees_file: payeeSet.file ?? null,
    rows_checked: rowsChecked,
    hosts_checked: hosts.size,
    distinct_census_addresses: censusAddresses.size,
    payees_total: payees.size,
    payees_evm: evmCount,
    payees_non_evm: payees.size - evmCount,
    census: census.counts ?? null,
    additions: null,
    uncovered: null,
  };

  if (additions) {
    const list = Array.isArray(additions.additions) ? additions.additions : null;
    if (!list) {
      problems.push("additions file has no additions[] array");
    } else {
      const seenAdd = new Set();
      let evm = 0;
      for (const entry of list) {
        const value = canonicalPayee(entry?.address);
        if (!value || !isValidPayee(value)) {
          problems.push(`additions list contains invalid address ${JSON.stringify(entry?.address)}`);
          continue;
        }
        if (seenAdd.has(value.toLowerCase())) problems.push(`additions list lists ${value} more than once`);
        seenAdd.add(value.toLowerCase());
        if (isEvmPayee(value)) evm += 1;
        if (!payees.has(value.toLowerCase())) {
          problems.push(`addition ${value} is listed but missing from the payee set`);
        }
        if (entry.kind !== (isEvmPayee(value) ? "evm" : "non_evm")) {
          problems.push(`addition ${value} has kind=${String(entry.kind)} but is ${isEvmPayee(value) ? "evm" : "non_evm"}`);
        }
      }
      const counts = additions.counts ?? {};
      if (Number.isInteger(counts.distinct_additions) && counts.distinct_additions !== list.length) {
        problems.push(`additions counts.distinct_additions=${counts.distinct_additions} disagrees with ${list.length} rows`);
      }
      if (Number.isInteger(counts.evm) && counts.evm !== evm) {
        problems.push(`additions counts.evm=${counts.evm} disagrees with ${evm} EVM additions`);
      }
      checked.additions = { total: list.length, evm, non_evm: list.length - evm };
    }
  }

  if (uncovered) {
    const list = Array.isArray(uncovered.hosts) ? uncovered.hosts : null;
    if (!list) {
      problems.push("uncovered merged hosts file has no hosts[] array");
    } else {
      let dated = 0;
      for (const entry of list) {
        const host = String(entry?.host ?? "").trim();
        if (!host) {
          problems.push("uncovered merged hosts row has no host");
          continue;
        }
        if (entry.payTo !== null && entry.payTo !== undefined) {
          const value = canonicalPayee(entry.payTo);
          if (!value || !isValidPayee(value)) {
            problems.push(`uncovered merged host ${host}: invalid payTo ${JSON.stringify(entry.payTo)}`);
          } else if (!payees.has(value.toLowerCase())) {
            problems.push(`uncovered merged host ${host}: census payTo ${value} is not in the payee set`);
          }
        }
        if (typeof entry.payee_probe_date === "string" && DATE_RE.test(entry.payee_probe_date) && Number.isFinite(Date.parse(entry.payee_probe_date))) {
          dated += 1;
        } else {
          problems.push(`uncovered merged host ${host}: missing or invalid payee_probe_date ${JSON.stringify(entry.payee_probe_date)}`);
        }
      }
      const counts = uncovered.counts ?? {};
      if (Number.isInteger(counts.in_neither) && counts.in_neither !== list.length) {
        problems.push(`uncovered counts.in_neither=${counts.in_neither} disagrees with ${list.length} hosts`);
      }
      checked.uncovered = { total: list.length, dated };
    }
  }

  return { ok: problems.length === 0, problems, checked };
}

function readInput(file, label, repoRoot) {
  const path = isAbsolute(file) ? file : resolve(repoRoot, file);
  if (!existsSync(path)) throw new Error(`${label} not found: ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${label} is not valid JSON (${path}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function runCheck(options, repoRoot = ROOT) {
  const census = readInput(options.census, "census payTo snapshot", repoRoot);
  const payeeSet = readInput(options.payees, "payee set", repoRoot);
  const additions = options.additions ? readInput(options.additions, "additions list", repoRoot) : null;
  const uncovered = options.uncovered ? readInput(options.uncovered, "uncovered merged hosts", repoRoot) : null;
  return evaluateCensusPayeeSet({
    census: { ...census, file: options.census },
    payeeSet: { ...payeeSet, file: options.payees },
    additions,
    uncovered,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = parseCheckArgs();
  } catch (error) {
    console.error(`check-census-payee-set: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
  if (options.help) {
    console.log(
      "usage: check-census-payee-set.mjs [--census FILE] [--payees FILE] [--additions FILE] [--uncovered FILE] [--json]\n" +
        "  fails when a census payTo host's address is not in the committed payee set",
    );
    process.exit(0);
  }
  try {
    const result = runCheck(options);
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.ok) {
      const c = result.checked;
      console.log(
        `check-census-payee-set: ok — ${c.hosts_checked.toLocaleString("en-US")} census payTo hosts agree with the ` +
          `${c.payees_total.toLocaleString("en-US")}-address payee set (${c.distinct_census_addresses.toLocaleString("en-US")} distinct census addresses` +
          `${c.additions ? `; ${c.additions.total} additions listed (${c.additions.evm} EVM + ${c.additions.non_evm} non-EVM)` : ""}` +
          `${c.uncovered ? `; ${c.uncovered.total} uncovered merged hosts dated` : ""})`,
      );
    } else {
      for (const problem of result.problems) console.error(`  FAIL  ${problem}`);
      console.error(`\ncheck-census-payee-set: ${result.problems.length} problem(s)`);
    }
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`check-census-payee-set: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

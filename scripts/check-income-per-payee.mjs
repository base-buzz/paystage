#!/usr/bin/env node
/**
 * Every published earnings figure is the payee's, counted once (#813 / R148).
 *
 * R148 found that `income7dUsd` is the payee's own 7-day income printed once per hostname: 15 of 16
 * multi-host payee groups report the identical figure on every host. So a total that sums the hosts
 * counts one seller N times, and a per-host ranking of that column is not a ranking of sellers. This
 * guard holds the three promises the row makes:
 *
 *   1. **the payee income total re-derives from the artefact** — the sum of the committed payee rows
 *      equals `totals.incomeUsd`, and every row re-derives from the two committed inputs with each
 *      payee's identical income values collapsed to one;
 *   2. **a payee with several hosts contributes once** — for every multi-host payee the artefact's
 *      income is the sum of its *distinct* income values, never host count × a value, and the income
 *      ranking carries one row per payee;
 *   3. **no published per-host earnings figure exists without the repeat warning** — every reader-facing
 *      surface that prints an income figure must carry the sentence that says income is the payee's
 *      total repeated on each host and that summing the hosts is wrong, and no source may publish an
 *      income-per-transfer figure derived from it.
 *
 * Static, no network. `--check` is the CI mode; the default is the same check.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTEFACT = join(ROOT, "apps/console/src/lib/market-payees.generated.json");
const SWEEP = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const VOLUME = join(ROOT, "apps/console/src/lib/market-payees.volume.json");

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const readText = (file) => readFileSync(file, "utf8");

/** The clause every earnings surface must carry. Matching is on the wording, not on the import. */
export const REQUIRED_WARNING_CLAUSES = [
  "repeated on each of its",
  "it is not one figure per host",
  "Summing a payee's hosts would count the same income again",
];

/**
 * Fields whose presence in a rendered page means the page publishes a **per-payee or per-host** earnings
 * figure, which is the figure R148 showed repeats. A day-level aggregate such as `incomeCountedUsd` is a
 * market total rather than a host's income, so it is not in this list: the warning belongs beside a
 * figure a reader could add per host, not beside a count of the whole market.
 */
const INCOME_FIELDS = ["income7dUsd", "incomeUsd"];

const round2 = (value) => Math.round(value * 100) / 100;

/** Throw on the first broken promise; the CLI wrapper turns it into exit 1 and a printed reason. */
const fail = (message) => {
  throw new Error(message);
};

/**
 * Re-derive the payee income from the two committed inputs, independently of `scripts/lib/market-payees.mjs`.
 *
 * The independent half matters: if this repeated the generator's arithmetic, a wrong rule would agree
 * with itself. Here the collapse is written out — one income per distinct value a payee reports.
 */
export function reDerivePayeeIncome(sweep, volume) {
  const byHost = new Map(volume.rows.filter((row) => row && typeof row.host === "string").map((row) => [row.host.trim().toLowerCase(), row]));
  const incomes = new Map();
  const hosts = new Map();
  const hostIncomes = [];
  let rawIncome = 0;
  let joined = 0;
  for (const row of sweep.rows) {
    const observed = byHost.get(String(row?.host ?? "").trim().toLowerCase());
    if (!observed) continue;
    const address = String(row.payTo ?? "").trim().toLowerCase();
    if (address === "" || /^0x0{40}$/.test(address)) continue;
    if ((row.payToAll ?? []).some((value) => typeof value === "string" && /^0x0{40}$/.test(value.trim().toLowerCase()))) continue;
    if (!incomes.has(address)) incomes.set(address, new Set());
    incomes.get(address).add(Number(observed.income7dUsd ?? 0));
    if (!hosts.has(address)) hosts.set(address, new Set());
    hosts.get(address).add(String(row.host).trim().toLowerCase());
    hostIncomes.push({ host: String(row.host).trim().toLowerCase(), address, incomeUsd: Number(observed.income7dUsd ?? 0) });
    rawIncome += Number(observed.income7dUsd ?? 0);
    joined += 1;
  }
  const rows = [...incomes.entries()].map(([address, values]) => ({
    address,
    hosts: hosts.get(address).size,
    incomeUsd: round2([...values].reduce((sum, value) => sum + value, 0)),
    distinctIncomes: values.size,
    values: [...values],
  }));
  // The ordering a reader gets by ranking hosts on the same income column: one entry per hostname.
  const hostOrder = [...hostIncomes].sort((a, b) => b.incomeUsd - a.incomeUsd || a.host.localeCompare(b.host));
  const firstHostRank = new Map();
  hostOrder.forEach((entry, index) => {
    if (!firstHostRank.has(entry.address)) firstHostRank.set(entry.address, index + 1);
  });
  return { rows, rawIncome: round2(rawIncome), joined, hostOrder, firstHostRank };
}

/**
 * The clauses a surface is missing. Empty when the surface renders the shared constant or the numeric
 * per-payee sentence, because both carry the full wording.
 */
export function warningMissing(text) {
  if (/\{INCOME_REPEAT_WARNING\}|incomeRepeatSentence\(/.test(text)) return [];
  return REQUIRED_WARNING_CLAUSES.filter((clause) => !text.includes(clause));
}

/** Find the reader-facing files that print an earnings figure. */
export function earningsSurfaces() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(path);
      } else if (/\.tsx$/.test(entry.name)) {
        files.push(path);
      }
    }
  };
  walk(join(ROOT, "apps/console/src/app"));
  walk(join(ROOT, "apps/console/src/components"));
  return files.filter((file) => {
    const text = readText(file);
    if (/\.generated\./.test(file)) return false;
    return INCOME_FIELDS.some((field) => text.includes(field));
  });
}

/**
 * Run every promise. Throws with the first broken one; returns the summary the CLI prints.
 *
 * Exported so the test suite can run the real check against the committed bytes, and can feed a
 * warning-less source string to `warningMissing` to prove the guard fails without the wording.
 */
export function checkIncomePerPayee() {
  const artefact = read(ARTEFACT);
  const sweep = read(SWEEP);
  const volume = read(VOLUME);

  if (!Array.isArray(artefact.payees) || artefact.payees.length === 0) fail("the artefact has no payee rows");
  if (artefact.incomeRanking === undefined) fail("the artefact has no income ranking — regenerate it with `node scripts/gen-market-payees.mjs`");

  // 1. The payee income total re-derives from the artefact's own rows.
  const rowTotal = round2(artefact.payees.reduce((sum, row) => sum + row.incomeUsd, 0));
  if (Math.abs(rowTotal - artefact.totals.incomeUsd) > 0.01) {
    fail(`totals.incomeUsd is $${artefact.totals.incomeUsd}, the payee rows sum to $${rowTotal}`);
  }

  // 2. Every row re-derives from the two committed inputs, and a payee with several hosts contributes once.
  const derived = reDerivePayeeIncome(sweep, volume);
  if (derived.rows.length !== artefact.payees.length) {
    fail(`${derived.rows.length} payees re-derive from the inputs, ${artefact.payees.length} are published`);
  }
  const derivedByAddress = new Map(derived.rows.map((row) => [row.address, row]));
  let multiHostPayees = 0;
  let multiHostRepeated = 0;
  for (const row of artefact.payees) {
    const expected = derivedByAddress.get(row.address);
    if (!expected) fail(`payee ${row.address} does not re-derive from the inputs`);
    if (Math.abs(expected.incomeUsd - row.incomeUsd) > 0.01) {
      fail(`payee ${row.address} publishes $${row.incomeUsd}, the inputs re-derive $${expected.incomeUsd}`);
    }
    if (expected.hosts !== row.hosts) {
      fail(`payee ${row.address} publishes ${row.hosts} hosts, the inputs re-derive ${expected.hosts}`);
    }
    if (row.hosts > 1) {
      multiHostPayees += 1;
      if (expected.distinctIncomes === 1) {
        multiHostRepeated += 1;
        // The R148 shape: N hosts, one income figure. The payee must publish that figure once, never N × it.
        const single = expected.values[0];
        if (Math.abs(row.incomeUsd - single) > 0.01) {
          fail(`payee ${row.address} has ${row.hosts} hosts at $${single} each and publishes $${row.incomeUsd} — its income was multiplied by the host count`);
        }
      }
    }
  }
  if (multiHostPayees === 0) fail("no multi-host payee exists — the per-payee collapse is untested by this data");
  if (multiHostRepeated === 0) fail("no multi-host payee repeats one income figure — the R148 premise this guard exists for is gone");
  if (Math.abs(round2(derived.rows.reduce((sum, row) => sum + row.incomeUsd, 0)) - artefact.totals.incomeUsd) > 0.01) {
    fail("the payee income total does not re-derive from the committed inputs");
  }
  if (derived.rawIncome < artefact.totals.incomeUsd - 0.01) fail("the published income exceeds the raw joined income");

  // 3. The income ranking is the payee order, one row per payee, and its rank change re-derives.
  const byIncome = [...artefact.payees].sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address));
  const top = artefact.incomeRanking.top;
  if (!Array.isArray(top) || top.length !== 10) fail("the income ranking must publish exactly the top ten payees");
  const seen = new Set();
  top.forEach((row, index) => {
    if (seen.has(row.address)) fail(`the income ranking lists ${row.address} twice — one seller is one rank`);
    seen.add(row.address);
    if (row.rank !== index + 1 || row.address !== byIncome[index].address) fail(`income rank ${index + 1} is not the payee income order`);
    if (row.rankChange !== row.hostOrderRank - row.rank) fail(`rank change on ${row.address} does not re-derive (host rank − payee rank)`);
    if (row.hostOrderRank !== derived.firstHostRank.get(row.address)) {
      fail(`host-order rank ${row.hostOrderRank} on ${row.address} does not re-derive from the hosts`);
    }
  });
  // The repeating sentence's claim: the same ten sellers hold the first N host slots, N − 10 of them repeats.
  const hostSlots = top[top.length - 1].hostOrderRank;
  const prefixOwners = derived.hostOrder.slice(0, hostSlots).filter((entry) => seen.has(entry.address)).length;
  if (prefixOwners !== hostSlots) {
    fail(`the host-level top ${hostSlots} slots are not all the top-ten payees' hosts — the rank-change copy would be wrong`);
  }

  // 4. Every surface that prints an earnings figure carries the repeat warning, and none divides income by calls.
  const surfaces = earningsSurfaces();
  if (surfaces.length === 0) fail("no earnings surface was found — the warning guard is not covering anything");
  for (const file of surfaces) {
    const missing = warningMissing(readText(file));
    if (missing.length > 0) {
      fail(`${file.replace(`${ROOT}/`, "")} publishes an earnings figure without the per-host repeat warning (missing: ${missing.join(" | ")})`);
    }
  }
  const divisionPattern = /(income(?:7d)?Usd|income\.countedUsd)\s*\/\s*\w*(?:transfers|calls|payers)/i;
  for (const file of [join(ROOT, "apps/console/src/lib/market-payees.ts"), ...surfaces]) {
    if (divisionPattern.test(readText(file))) {
      fail(`${file.replace(`${ROOT}/`, "")} divides income by transfers/calls — a per-host income-per-call figure is not published`);
    }
  }

  return {
    incomeUsd: artefact.totals.incomeUsd,
    payees: artefact.payees.length,
    multiHostPayees,
    multiHostRepeated,
    topShare: top[0].shareOfIncome,
    surfaces: surfaces.length,
  };
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const summary = checkIncomePerPayee();
    console.log(
      `check-income-per-payee: ok — $${summary.incomeUsd.toLocaleString("en-US")} across ${summary.payees.toLocaleString("en-US")} payees, ` +
        `${summary.multiHostPayees} multi-host payees counted once (${summary.multiHostRepeated} repeat one figure), ` +
        `top payee ${(summary.topShare * 100).toFixed(2)}% of income, ${summary.surfaces} earnings surfaces carry the repeat warning`,
    );
  } catch (error) {
    console.error(`check-income-per-payee: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

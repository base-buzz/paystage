#!/usr/bin/env node
/**
 * Derive 402board's topic categories from the observatory provider capture (#1271).
 *
 * The board already ranks host listings from the observatory's 7-day capture. A category is a
 * selection over that same population, not a second list of hand-curated names: the script
 * reads a stored capture, selects rows whose host or name matches the category's word-boundary
 * pattern, keeps the fields the page renders, and derives the category's two measured volumes
 * from the selected rows.
 *
 * The committed output carries the capture's date, source, snapshot path and both digests, so
 * `--check` can prove the rows and totals are the capture's own without needing the ops volume.
 * When the snapshot is mounted it also re-derives the selection from the snapshot and compares
 * the bytes.
 *
 *   node scripts/gen-board-categories.mjs [snapshot.json.gz]
 *   node scripts/gen-board-categories.mjs --check
 *
 * Exit 0 written/in step · 1 drift, malformed proof or a failed check · 2 unreadable input.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/board-categories.generated.json");
const DEFAULT_SNAPSHOT = process.env.PAYSTAGE_CATEGORY_SNAPSHOT ?? "/work/ops/docs/state/market-snapshots/2026-12-13-3cea1eb790a4337e.json.gz";
export const SCHEMA = "paystage.board-categories/1";
export const CAPTURE_AT = "2026-12-13";
export const CAPTURE_SHA8 = "3cea1eb790a4337e";

/**
 * The category definitions. Each one is a selection rule over the same capture; the label is the
 * string the board publishes and the pattern is stated so a reader can reproduce the cohort.
 */
export const CATEGORIES = [
  {
    id: "stock-equity-rwa",
    label: "stock/equity/RWA",
    definition:
      "Host listings whose host or name names stocks, equities, RWA, tokenized assets or shares. " +
      "Selected by a word-boundary search over host and name in the capture.",
    pattern: String.raw`\b(stock|stocks|equity|equities|rwa|tokenized|shares)\b`,
    flags: "i",
  },
];

const num = (value) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
};
const round6 = (value) => Math.round(value * 1e6) / 1e6;
const isTokenizedEquity = (name) => /tokenized\s+equit/i.test(String(name ?? ""));

function factsFromPath(path) {
  const match = /(\d{4}-\d{2}-\d{2})-([0-9a-f]{8,64})\.json(?:\.gz)?$/.exec(path);
  if (!match) throw new Error(`gen-board-categories: cannot read the date and digest from ${path}`);
  return { at: match[1], sha8: match[2] };
}

function readSnapshot(path) {
  const buffer = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error(`gen-board-categories: ${path} is not an array of provider rows`);
  return {
    rows,
    sha256: createHash("sha256").update(text).digest("hex"),
    fileSha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

function select(rows, category) {
  const re = new RegExp(category.pattern, category.flags);
  return rows.filter((row) => re.test(String(row?.host ?? "")) || re.test(String(row?.name ?? "")));
}

function rowView(row) {
  const price = num(row?.cheapestUsd);
  return {
    host: String(row?.host ?? "").trim().toLowerCase(),
    name: typeof row?.name === "string" && row.name.trim() !== "" ? row.name.trim() : null,
    live: row?.live === true,
    checkedAt: typeof row?.checkedAt === "string" ? row.checkedAt : null,
    priceUsd: price,
    transfers7d: Math.max(0, Math.round(num(row?.transfers7d) ?? 0)),
    payers7d: Math.max(0, Math.round(num(row?.payers7d) ?? 0)),
    income7dUsd: round6(Math.max(0, num(row?.income7dUsd) ?? 0)),
    networks: Array.isArray(row?.networks) ? row.networks.map(String) : [],
    payoutAddressShared: row?.payoutAddressShared === true,
    lastCheck: row?.lastCheck
      ? { httpStatus: row.lastCheck.httpStatus ?? null, note: row.lastCheck.note ?? null }
      : null,
  };
}

export function buildFromRows(rows, source) {
  const categories = CATEGORIES.map((definition) => {
    const selected = select(rows, definition).map(rowView);
    selected.sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host));
    const totals = {
      hosts: selected.length,
      transfers7d: selected.reduce((sum, row) => sum + row.transfers7d, 0),
      payers7d: selected.reduce((sum, row) => sum + row.payers7d, 0),
      income7dUsd: round6(selected.reduce((sum, row) => sum + row.income7dUsd, 0)),
      shareOfProviders: rows.length === 0 ? 0 : selected.length / rows.length,
    };
    return {
      id: definition.id,
      label: definition.label,
      definition: definition.definition,
      selection: { fields: ["host", "name"], pattern: definition.pattern, flags: definition.flags },
      totals,
      tokenizedEquity: {
        hosts: selected.filter((row) => isTokenizedEquity(row.name)).map((row) => row.host),
        definition: "Selected rows whose name names tokenized equities.",
      },
      hosts: selected,
    };
  });

  return {
    schema: SCHEMA,
    capture: {
      at: source.at,
      source: "https://logicnodes.io/v1/observatory/providers",
      snapshot: source.snapshot,
      sha256: source.sha256,
      fileSha256: source.fileSha256,
      providers: rows.length,
      windowDays: 7,
      definition:
        "USDC transfers to payout addresses over 7 days — the observatory's own reported count and income, " +
        "multi-chain (all networks), not our Base-mainnet index and not HTTP calls. A shared payout address " +
        "reports the same income on each host that advertises it.",
    },
    categories,
  };
}

function buildFromPath(path) {
  const abs = resolve(path);
  const { at, sha8 } = factsFromPath(abs);
  const { rows, sha256, fileSha256 } = readSnapshot(abs);
  if (!sha256.startsWith(sha8)) {
    throw new Error(`gen-board-categories: ${abs} hashes to ${sha256}, which does not start with its name's ${sha8}`);
  }
  return buildFromRows(rows, {
    at,
    snapshot: `docs/state/market-snapshots/${abs.split("/").pop()}`,
    sha256,
    fileSha256,
  });
}

/** Internal proof: every published total re-derives from the committed host rows. */
export function problems(record) {
  const problems = [];
  if (record?.schema !== SCHEMA) problems.push(`schema is ${String(record?.schema)}, expected ${SCHEMA}`);
  if (record?.capture?.at !== CAPTURE_AT) problems.push(`capture.at is ${String(record?.capture?.at)}, expected ${CAPTURE_AT}`);
  if (!Number.isInteger(record?.capture?.providers) || record.capture.providers <= 0) {
    problems.push("capture.providers is not a positive integer");
  }
  if (typeof record?.capture?.sha256 !== "string" || !record.capture.sha256.startsWith(CAPTURE_SHA8)) {
    problems.push(`capture.sha256 does not start with ${CAPTURE_SHA8}`);
  }
  if (!Array.isArray(record?.categories) || record.categories.length !== CATEGORIES.length) {
    problems.push(`categories has ${record?.categories?.length ?? "no"} entries, expected ${CATEGORIES.length}`);
    return problems;
  }
  for (const definition of CATEGORIES) {
    const category = record.categories.find((entry) => entry?.id === definition.id);
    if (!category) {
      problems.push(`category ${definition.id} is missing`);
      continue;
    }
    if (category.label !== definition.label) problems.push(`category ${definition.id} label is ${String(category.label)}`);
    const rows = Array.isArray(category.hosts) ? category.hosts : [];
    if (rows.length === 0) problems.push(`category ${definition.id} has no hosts`);
    if (category.totals?.hosts !== rows.length) {
      problems.push(`category ${definition.id} totals.hosts ${String(category.totals?.hosts)} != rows ${rows.length}`);
    }
    const hosts = new Set();
    const re = new RegExp(definition.pattern, definition.flags);
    let transfers = 0;
    let payers = 0;
    let income = 0;
    for (const row of rows) {
      if (typeof row?.host !== "string" || row.host === "") problems.push(`category ${definition.id} has a row with no host`);
      if (hosts.has(row?.host)) problems.push(`category ${definition.id} lists ${row.host} twice`);
      hosts.add(row?.host);
      if (typeof row?.live !== "boolean") problems.push(`category ${definition.id} row ${row?.host} has no live flag`);
      if (row?.checkedAt !== null && !/^\d{4}-\d{2}-\d{2}/.test(String(row?.checkedAt))) {
        problems.push(`category ${definition.id} row ${row?.host} has no readable checkedAt beside its live flag`);
      }
      if (!re.test(String(row?.host)) && !re.test(String(row?.name ?? ""))) {
        problems.push(`category ${definition.id} includes ${row?.host}, which does not match the selection rule`);
      }
      if (!Number.isInteger(row?.transfers7d) || row.transfers7d < 0) problems.push(`category ${definition.id} row ${row?.host} has no integer transfers7d`);
      if (!Number.isInteger(row?.payers7d) || row.payers7d < 0) problems.push(`category ${definition.id} row ${row?.host} has no integer payers7d`);
      if (!Number.isFinite(row?.income7dUsd) || row.income7dUsd < 0) problems.push(`category ${definition.id} row ${row?.host} has no finite income7dUsd`);
      transfers += Number(row?.transfers7d) || 0;
      payers += Number(row?.payers7d) || 0;
      income += Number(row?.income7dUsd) || 0;
    }
    if (category.totals?.transfers7d !== transfers) {
      problems.push(`category ${definition.id} totals.transfers7d ${String(category.totals?.transfers7d)} != sum ${transfers}`);
    }
    if (category.totals?.payers7d !== payers) {
      problems.push(`category ${definition.id} totals.payers7d ${String(category.totals?.payers7d)} != sum ${payers}`);
    }
    if (Math.abs((category.totals?.income7dUsd ?? -1) - round6(income)) > 1e-6) {
      problems.push(`category ${definition.id} totals.income7dUsd ${String(category.totals?.income7dUsd)} != sum ${round6(income)}`);
    }
    const share = rows.length / record.capture.providers;
    if (Math.abs((category.totals?.shareOfProviders ?? -1) - share) > 1e-12) {
      problems.push(`category ${definition.id} totals.shareOfProviders does not re-derive`);
    }
    const tokenized = rows.filter((row) => isTokenizedEquity(row.name)).map((row) => row.host);
    const stated = Array.isArray(category.tokenizedEquity?.hosts) ? category.tokenizedEquity.hosts : [];
    if (JSON.stringify(stated) !== JSON.stringify(tokenized)) {
      problems.push(`category ${definition.id} tokenizedEquity.hosts does not re-derive`);
    }
    for (let i = 1; i < rows.length; i += 1) {
      const previous = rows[i - 1];
      const current = rows[i];
      if (previous.transfers7d < current.transfers7d || (previous.transfers7d === current.transfers7d && previous.host.localeCompare(current.host) > 0)) {
        problems.push(`category ${definition.id} rows are not sorted by transfers7d then host`);
        break;
      }
    }
  }
  return problems;
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("gen-board-categories: the committed artefact is missing");
      process.exit(1);
    }
    const committed = JSON.parse(readFileSync(OUT, "utf8"));
    const found = problems(committed);
    if (found.length > 0) {
      for (const problem of found) console.error(`  FAIL ${problem}`);
      process.exit(1);
    }
    const snapshot = process.argv.slice(2).find((value) => !value.startsWith("-")) ?? DEFAULT_SNAPSHOT;
    if (existsSync(snapshot)) {
      const rebuilt = buildFromPath(snapshot);
      if (JSON.stringify(rebuilt) !== JSON.stringify(committed)) {
        console.error(`gen-board-categories: ${OUT} is out of step with ${snapshot}`);
        process.exit(1);
      }
      console.log(`gen-board-categories: ok — ${committed.categories[0].totals.hosts} hosts for ${committed.categories[0].label}, capture ${committed.capture.at}, snapshot matches`);
    } else {
      console.log(`gen-board-categories: ok — internal derivation for capture ${committed.capture.at}; snapshot not mounted at ${snapshot}`);
    }
    process.exit(0);
  }

  const input = process.argv.slice(2).find((value) => !value.startsWith("-")) ?? DEFAULT_SNAPSHOT;
  if (!existsSync(input)) {
    console.error(`gen-board-categories: no snapshot at ${input}`);
    process.exit(2);
  }
  let record;
  try {
    record = buildFromPath(input);
  } catch (error) {
    console.error(`gen-board-categories: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const found = problems(record);
  if (found.length > 0) {
    for (const problem of found) console.error(`  FAIL ${problem}`);
    process.exit(1);
  }
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
  console.log(
    `gen-board-categories: wrote ${record.categories.length} category(ies), ${record.categories[0].totals.hosts} hosts, capture ${record.capture.at} → ${OUT}`,
  );
}

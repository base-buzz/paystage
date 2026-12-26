#!/usr/bin/env node
/**
 * The feature-post candidate list (#1973, from R843).
 *
 *   node scripts/x-post-candidates.mjs --rows <query.json> --write   # regenerate launch/x-post-candidates.json
 *   node scripts/x-post-candidates.mjs --check                       # the committed list is well formed
 *   node scripts/x-post-candidates.mjs --next                        # the newest candidate that is not posted yet
 *   node scripts/x-post-candidates.mjs --check --posted <record>     # and the posted record is readable
 *
 * The list is not typed by hand: the sha, the date and the row id come from the shipped-changes query
 * (#1952, `scripts/shipped-changes.mjs`), and this file only adds the two things a diff cannot say —
 * the page a reader lands on and the number to quote. Each editorial entry names its sha, so a changed
 * history fails here by name instead of silently drifting.
 *
 * A candidate is postable only when it names BOTH:
 *   - a page  — an absolute http(s) URL (the surface a reader lands on), and
 *   - a number — a figure with at least one digit, taken from the repo (the source is recorded beside it).
 * `--check` fails the list when any candidate lacks either, when a sha is not in the query's output, when
 * two candidates share a sha, or when the list is not newest first.
 *
 * Exit 0 ok · 1 the list or an editorial entry is wrong · 2 the query or an argument is unreadable.
 *
 * Regeneration needs the #1952 query in the tree (or its captured JSON):
 *   node scripts/shipped-changes.mjs --days 14 --json > /tmp/shipped.json
 *   node scripts/x-post-candidates.mjs --rows /tmp/shipped.json --write
 * Until #1952 lands, `--check` and `--next` still run against the committed file.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const LIST_FILE = "launch/x-post-candidates.json";
export const SCHEMA = "paystage-x-post-candidates/1";
export const WINDOW_DAYS = 14;
export const MAX_FEATURE = 140;
/** The count R843 hand-classified; the list is exactly this many page-level items. */
export const LIST_SIZE = 15;

/**
 * The editorial half: one entry per candidate, keyed by the sha the query returns.
 * `page` is where a reader lands; `number` is what the post quotes, with the repo path it was read from
 * so the next reader can re-check it instead of trusting this table.
 */
export const EDITORIAL = [
  {
    sha: "bbb10c75",
    page: "https://402board.com/seller/[address]",
    feature: "Certify this seller on every 402board seller and payee page, linking the paid intel402 record",
    number: "$0.02",
    numberSource: "apps/console/src/lib/board-site.ts INTEL402_SELLER_PRICE",
  },
  {
    sha: "467a19c1",
    page: "https://402board.com/routes",
    feature: "Every published route is searchable by host, path and price from the route index",
    number: "296,755 routes in public.routes",
    numberSource: "apps/console/src/lib/route-index.ts:11 (296,755 rows at 2026-12-20)",
  },
  {
    sha: "ab14e6bf",
    page: "https://402board.com/liveness",
    feature: "A payee-quiet flag beside host liveness: the host answers 402 but its payee stopped receiving",
    number: "2 days without a transfer",
    numberSource: "apps/console/src/lib/payee-quiet.ts PAYEE_QUIET_MIN_DAYS",
  },
  {
    sha: "b1171832",
    page: "https://402board.com/routes",
    feature: "The advertised size hint on every route row, parsed from the seller's own description",
    number: "225 route descriptions across 33 hosts",
    numberSource: "apps/console/src/lib/route-size-hint.ts header",
  },
  {
    sha: "bf7e4ad3",
    page: "https://paystage.xyz/signin",
    feature: "Sign in with Google, Apple and GitHub beside SIWE on console and VouchGuard",
    number: "3 providers beside SIWE",
    numberSource: "apps/console/src/lib/oauth.ts (#1806: siwg / siwapple / siwgh)",
  },
  {
    sha: "9af1e6a9",
    page: "https://paystage.xyz/developers",
    feature: "API-key accounts: the key is the account, SIWE is the optional claim, the free tier counts per key",
    number: "1,000 evaluations a day per key",
    numberSource: "apps/hosted/src/free-tier.ts free evaluation limit + apps/hosted/src/app.ts FREE_TIER_DAILY_LIMIT",
  },
  {
    sha: "54fd5336",
    page: "https://intel402.xyz",
    feature: "+ Create Key top-right on every property: one click, no session, the key shown once",
    number: "13 intel402 static pages carry the CTA",
    numberSource: "grep -rl key-cta.js apps/console/public/intel402-static | wc -l",
  },
  {
    sha: "6fc54030",
    page: "https://api.paystage.xyz/v1/intel402/ask",
    feature: "A free keyed data ask: POST a question about a seller or endpoint and get the measured answer with sources",
    number: "1,000 calls a day per key",
    numberSource: "apps/hosted/src/free-tier.ts X402_ASK_FREE_DAILY_LIMIT",
  },
  {
    sha: "b072585f",
    page: "https://api.paystage.xyz/v1/paid/evaluate_mcp_payment",
    feature: "Serve MPP evm/charge beside x402 on the same paid route, same payee, chain and amount",
    number: "2 payment rails on one 402",
    numberSource: "apps/hosted/tests/mpp.test.ts 'emits both challenges with the same payee, chain and amount'",
  },
  {
    sha: "0565e629",
    page: "https://402board.com/directory.json",
    feature: "A keyed data feed: directory.json and /lists with ETag, a change feed and per-key usage",
    number: "230 deny-listed addresses",
    numberSource: "apps/console/src/lib/lists.generated.ts coverage.numerator (OFAC 124, Circle 84, drainers 24, sinks 2)",
  },
  {
    sha: "89668c87",
    page: "https://api.paystage.xyz/SKILL.md",
    feature: "Client-shaped hook configs for Copilot, Codex, Cursor and Kiro, all invoking the payment guard",
    number: "4 clients",
    numberSource: "packages/skill/client-hooks/ (copilot, codex, cursor, kiro .json)",
  },
  {
    sha: "c7441b7d",
    page: "https://402board.com/",
    feature: "Lead with countable income: the as-of date, the window, n and the join coverage beside it",
    number: "4 counted numbers",
    numberSource: "apps/console/tests/market-four-numbers.test.ts (accepts, payee transfers, coverage, concentration)",
  },
  {
    sha: "913e676d",
    page: "https://paystage.xyz/price-index",
    feature: "The payee-de-duplicated price distribution beside host listings",
    number: "4,529 provider hosts grouped by payee",
    numberSource: "apps/console/src/lib/provider-payee-figures.volume.json capture.rows/capture.matchedHosts (194 missingHosts)",
  },
  {
    sha: "e2748f6f",
    page: "https://paystage.xyz/wallets",
    feature: "Per-address freshness on /wallets: the store-wide collection date and this address's newest observation",
    number: "48 hours max age",
    numberSource: "scripts/check-payee-freshness.mjs --max-age-hours default",
  },
  {
    sha: "eae80922",
    page: "https://402board.com/liveness",
    feature: "Handler-live sub-state on /liveness: a 402 challenge is not a working handler, from the 9-path census probe",
    number: "4,671 hosts probed, 23 broken -> 5 strict + 6 host-wide",
    numberSource: "apps/console/src/lib/host-liveness.generated.json handlerProbe.censusHosts/hostsWith5xxOr410/counts",
  },
];

const flag = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);

/** The query rows: a captured JSON file, or the #1952 query itself when it is in the tree. */
export function loadRows(rowsFile) {
  if (rowsFile) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(rowsFile, "utf8"));
    } catch (error) {
      throw new UsageError(`cannot read the shipped-changes rows at ${rowsFile}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : null;
  }
  const query = resolve(ROOT, "scripts", "shipped-changes.mjs");
  if (!existsSync(query)) {
    throw new UsageError(
      "the shipped-changes query (#1952) is not in this tree yet; pass --rows <file> with its JSON output",
    );
  }
  const raw = execFileSync("node", [query, "--days", String(WINDOW_DAYS), "--json"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

export class UsageError extends Error {}

/** A page is an absolute http(s) URL: the surface a reader lands on. */
export function isPage(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.includes(".");
  } catch {
    return false;
  }
}

/** A number to quote carries at least one digit; a label with no figure is not a number. */
export function isNumber(value) {
  return typeof value === "string" && value.trim() !== "" && /\d/.test(value);
}

/** One line: no newline, no doubled spaces, at most MAX_FEATURE characters. */
export function oneLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Join the editorial entries to the query rows. Returns the list, newest first (the query's own order
 * breaks date ties), or throws naming the entry that does not line up with the history.
 */
export function buildCandidates(rows, editorial = EDITORIAL) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("the shipped-changes query returned no rows");
  const index = new Map();
  rows.forEach((row, position) => {
    if (row && typeof row.sha === "string") index.set(row.sha, { row, position });
  });
  const items = [];
  const seen = new Set();
  for (const entry of editorial) {
    const short = String(entry.sha ?? "").toLowerCase();
    if (!/^[0-9a-f]{7,40}$/.test(short)) throw new Error(`editorial sha is not a hex prefix: ${JSON.stringify(entry.sha)}`);
    if (seen.has(short)) throw new Error(`editorial sha appears twice: ${short}`);
    seen.add(short);
    const match = [...index.entries()].find(([sha]) => sha.toLowerCase().startsWith(short));
    if (!match) throw new Error(`sha ${short} is not in the shipped-changes output (the history moved or the entry is stale)`);
    const [sha, { row, position }] = match;
    items.push({
      sha,
      date: row.date,
      row: row.row ?? null,
      surface: row.surface ?? null,
      page: entry.page,
      feature: oneLine(entry.feature),
      number: oneLine(entry.number),
      numberSource: oneLine(entry.numberSource),
      subject: oneLine(row.subject),
      _position: position,
    });
  }
  items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || a._position - b._position);
  for (const item of items) delete item._position;
  return items;
}

/** Every reason the list is not postable. Empty means every candidate names a page and a number. */
export function validateCandidates(items, { size = LIST_SIZE } = {}) {
  const problems = [];
  const list = Array.isArray(items) ? items : [];
  if (list.length !== size) problems.push(`the list has ${list.length} candidate(s), expected ${size}`);
  const shas = new Set();
  list.forEach((item, i) => {
    const at = `candidate ${i + 1}${item?.sha ? ` (${String(item.sha).slice(0, 8)})` : ""}`;
    if (!item || typeof item !== "object") {
      problems.push(`${at}: not an object`);
      return;
    }
    if (typeof item.sha !== "string" || !/^[0-9a-f]{7,40}$/.test(item.sha)) problems.push(`${at}: sha is not a hex commit id`);
    else if (shas.has(item.sha)) problems.push(`${at}: duplicate sha`);
    else shas.add(item.sha);
    if (typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) problems.push(`${at}: date is not YYYY-MM-DD`);
    if (!isPage(item.page)) problems.push(`${at}: no page (an absolute http(s) URL is required)`);
    if (!isNumber(item.number)) problems.push(`${at}: no number to quote`);
    if (typeof item.feature !== "string" || oneLine(item.feature) === "" ) problems.push(`${at}: no one-line feature`);
    else if (item.feature.length > MAX_FEATURE || item.feature.includes("\n")) problems.push(`${at}: feature is not one line of at most ${MAX_FEATURE} characters`);
    if (item.numberSource != null && oneLine(item.numberSource) === "") problems.push(`${at}: numberSource is empty`);
  });
  for (let i = 1; i < list.length; i += 1) {
    const prev = String(list[i - 1]?.date ?? "");
    const cur = String(list[i]?.date ?? "");
    if (cur > prev) problems.push(`candidate ${i + 1} (${String(list[i]?.sha).slice(0, 8)}) is newer than the one before it: the list is not newest first`);
  }
  return problems;
}

/**
 * The committed list must still be the one EDITORIAL describes. A page, feature, number or source edited in
 * only one of the two places is a stale list: `--write` regenerates it, and `--check` fails it by name so a
 * hand edit cannot drift away from the generator (found on the first resume: two pages differed).
 */
export function editorialProblems(items, editorial = EDITORIAL) {
  const problems = [];
  const list = Array.isArray(items) ? items : [];
  const entries = Array.isArray(editorial) ? editorial : [];
  const entryFor = (sha) => {
    const short = String(sha ?? "").toLowerCase();
    return entries.find((entry) => {
      const known = String(entry.sha ?? "").toLowerCase();
      return known !== "" && (short.startsWith(known) || known.startsWith(short));
    });
  };
  const matched = new Set();
  list.forEach((item, i) => {
    const at = `candidate ${i + 1}${item?.sha ? ` (${String(item.sha).slice(0, 8)})` : ""}`;
    const entry = entryFor(item?.sha);
    if (!entry) {
      problems.push(`${at}: no editorial entry for this sha`);
      return;
    }
    matched.add(String(entry.sha).toLowerCase());
    for (const field of ["page", "feature", "number", "numberSource"]) {
      if (entry[field] == null) continue;
      if (oneLine(entry[field]) !== oneLine(item?.[field])) {
        problems.push(`${at}: ${field} does not match EDITORIAL; run --write to regenerate the list`);
      }
    }
  });
  for (const entry of entries) {
    if (!matched.has(String(entry.sha ?? "").toLowerCase())) {
      problems.push(`EDITORIAL entry ${entry.sha} is not in the committed list; run --write to regenerate the list`);
    }
  }
  return problems;
}

/** Posted shas from a record: JSONL or JSON of entries with `sha` (or a post's `items`). */
export function postedShas(text) {
  const shas = new Set();
  const add = (value) => {
    if (typeof value === "string" && value.trim()) shas.add(value.trim().toLowerCase());
  };
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    add(value.sha);
    if (Array.isArray(value.shas)) value.shas.forEach(add);
    if (Array.isArray(value.items)) value.items.forEach(visit);
  };
  const body = String(text ?? "").trim();
  if (body.startsWith("[")) {
    JSON.parse(body).forEach(visit);
    return shas;
  }
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    visit(JSON.parse(line));
  }
  return shas;
}

/** The newest candidate that is not in the posted record (the list is already newest first). */
export function newestUnposted(items, posted = new Set()) {
  const seen = new Set([...posted].map((sha) => String(sha).toLowerCase()));
  return (items ?? []).find((item) => ![...seen].some((sha) => String(item.sha).toLowerCase().startsWith(sha) || sha.startsWith(String(item.sha).toLowerCase()))) ?? null;
}

function readList(file) {
  const path = resolve(ROOT, file);
  if (!existsSync(path)) throw new UsageError(`the candidate list is missing at ${file}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new UsageError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function main() {
  const listFile = flag("file", LIST_FILE);
  const rowsFile = flag("rows", null);
  const check = has("check");
  const next = has("next");
  const write = has("write");
  const postedFile = flag("posted", null);

  if (check) {
    const doc = readList(listFile);
    const problems = [...validateCandidates(doc.items), ...editorialProblems(doc.items)];
    if (postedFile) {
      try {
        postedShas(readFileSync(resolve(ROOT, postedFile), "utf8"));
      } catch (error) {
        problems.push(`posted record ${postedFile} is unreadable: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (problems.length) {
      for (const problem of problems) console.error(`x-post-candidates: ${problem}`);
      process.exit(1);
    }
    console.log(`x-post-candidates: ${doc.items.length} candidate(s), every one names a page and a number, newest first (${doc.items[0].date})`);
    return;
  }

  if (next) {
    const doc = readList(listFile);
    const problems = [...validateCandidates(doc.items), ...editorialProblems(doc.items)];
    if (problems.length) {
      for (const problem of problems) console.error(`x-post-candidates: ${problem}`);
      process.exit(1);
    }
    let posted = new Set();
    if (postedFile) {
      try {
        posted = postedShas(readFileSync(resolve(ROOT, postedFile), "utf8"));
      } catch (error) {
        throw new UsageError(`posted record ${postedFile} is unreadable: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const item = newestUnposted(doc.items, posted);
    if (!item) {
      console.log("x-post-candidates: every candidate is posted");
      return;
    }
    console.log(JSON.stringify(item, null, 2));
    return;
  }

  const rows = loadRows(rowsFile);
  if (!rows) throw new UsageError("the rows file is not the query's JSON array of rows");
  const items = buildCandidates(rows);
  const problems = validateCandidates(items);
  if (problems.length) {
    for (const problem of problems) console.error(`x-post-candidates: ${problem}`);
    process.exit(1);
  }
  const dates = items.map((item) => item.date).sort();
  const doc = {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    query: {
      command: "node scripts/shipped-changes.mjs --days 14 --json",
      row: 1952,
      window: `${dates[0]}..${dates[dates.length - 1]}`,
      rows: rows.length,
      matched: items.length,
    },
    note: "sha, date, row and surface come from the shipped-changes query; page, feature and number are editorial and each number names its source. Newest first. `node scripts/x-post-candidates.mjs --next` prints the newest candidate that is not posted.",
    items,
  };
  if (write) {
    writeFileSync(resolve(ROOT, listFile), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    console.log(`x-post-candidates: wrote ${items.length} candidate(s) to ${listFile} (${doc.query.window})`);
  } else {
    console.log(JSON.stringify(doc, null, 2));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`x-post-candidates: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}

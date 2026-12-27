#!/usr/bin/env node
/**
 * #1985 — the three feature posts: every number against the committed file it names.
 *
 * `launch/x-feature-posts.md` carries three posts, each with the number it quotes and the
 * committed source for that number. This check re-derives each number from the named file and
 * fails when the post, its `Numbers:` line or its source disagrees:
 *
 *   - 2,936 distinct payees from payee-sweep.generated.json (`summary.distinctPayees`); the
 *     4,723 hosts swept from `summary.hostsSwept` / `population.swept`
 *   - $0.02 from board-site.ts `INTEL402_SELLER_PRICE` and x402.ts `POST /v1/intel402/seller`
 *   - 1,000 evaluations/day from free-tier.ts `consumeFreeTierCall`'s default
 *   - 96 routes / 30 hosts from directory.generated.json `counts`
 *   - 230 addresses (OFAC 124 · Circle 84 · drainers 24 · non-receivable 2) from
 *     lists.generated.ts `coverage`
 *   - every post is <= 280 characters
 *   - every `Source:` file exists, and the required sources for each feature are named
 *
 *   node scripts/check-x-feature-posts.mjs            # offline, exit 0 clean / 1 drift
 *   node scripts/check-x-feature-posts.mjs --live     # also compare with 402board's live JSON;
 *                                                     # an unavailable network is reported, not failed
 *
 * `--live` is never run by CI; the default run reads committed files only.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const POSTS_FILE = "launch/x-feature-posts.md";
export const MAX_CHARS = 280;

/** The committed source each feature must name, on top of any extra source it cites. */
const REQUIRED_SOURCES = {
  1: [
    "apps/console/src/lib/payee-sweep.generated.json",
    "apps/console/src/lib/board-site.ts",
    "apps/hosted/src/x402.ts",
  ],
  2: [
    "apps/hosted/src/free-tier.ts",
    "apps/console/src/app/llms.txt/route.ts",
    "apps/hosted/src/routes/intel402-ask.ts",
    "apps/console/src/app/developers/page.tsx",
  ],
  3: [
    "apps/console/src/lib/directory.generated.json",
    "apps/console/src/lib/lists.generated.ts",
    "apps/console/src/lib/lists-api.ts",
    "apps/console/src/lib/board-feed.ts",
  ],
};

const EXPECTED_TITLES = {
  1: /Certify this seller/i,
  2: /\bkey\b/i,
  3: /keyed feed/i,
};

const SOURCE_PATH = /\b((?:apps|packages|scripts|docs|launch)\/[A-Za-z0-9_./-]+\.(?:json|ts|tsx|mjs|js|md|txt))\b/g;
const CURRENCY = /\$\d+(?:\.\d+)?/g;
const COMMA_NUMBER = /\b\d{1,3}(?:,\d{3})+\b/g;
const INTEGER = /\b\d+\b/g;

const read = (root, rel) => readFileSync(join(root, rel), "utf8");
const formatNumber = (value) => (Number.isInteger(value) ? value.toLocaleString("en-US") : null);
const message = (error) => error?.message ?? String(error);

function numericTokens(text, re) {
  return [...new Set([...text.matchAll(re)].map((match) => match[0]))];
}

function unknownTokens(text, re, allowed) {
  return numericTokens(text, re).filter((token) => !allowed.has(token));
}

/** Split the markdown into its three `## Feature N — title` sections and read the post, Numbers and Sources. */
export function parseFeaturePosts(markdown) {
  const heads = [...markdown.matchAll(/^##\s+Feature\s+(\d+)\s+[—–-]\s*(.+?)\s*$/gm)];
  return heads.map((head, index) => {
    const start = head.index + head[0].length;
    const end = index + 1 < heads.length ? heads[index + 1].index : markdown.length;
    const section = markdown.slice(start, end);

    const fence = /```[^\n]*\n([\s\S]*?)```/.exec(section);
    let post = fence ? fence[1].trim() : null;
    if (post === null) {
      const quoted = [...section.matchAll(/^>\s?(.*)$/gm)].map((match) => match[1]);
      if (quoted.length > 0) post = quoted.join("\n").trim();
    }

    const numbers = (/^Numbers:\s*(.+)$/m.exec(section)?.[1] ?? "").trim() || null;
    const sourceLines = [...section.matchAll(/^Source:\s*(.+)$/gm)].map((match) => match[1].trim());
    const ready = (/^Ready:\s*(.+)$/m.exec(section)?.[1] ?? "").trim() || null;

    return { id: Number(head[1]), title: head[2].trim(), post, numbers, sourceLines, ready };
  });
}

/** The repo paths a feature's `Source:` lines name. */
function sourcePaths(feature) {
  const paths = new Set();
  for (const line of feature.sourceLines) {
    for (const match of line.matchAll(SOURCE_PATH)) paths.add(match[1]);
  }
  return paths;
}

/**
 * Re-derive every number the posts quote from the committed files.
 * Exported so the test can prove a wrong number or a missing source fails.
 */
export function deriveNumbers(root = ROOT) {
  const problems = [];
  const derived = {};

  /* Certify this seller: 2,936 distinct payees from the 4,723-host sweep. */
  try {
    const sweep = JSON.parse(read(root, "apps/console/src/lib/payee-sweep.generated.json"));
    derived.distinctPayees = sweep?.summary?.distinctPayees;
    derived.hostsSwept = sweep?.summary?.hostsSwept ?? sweep?.population?.swept;
    if (!Number.isInteger(derived.distinctPayees)) {
      problems.push("payee-sweep.generated.json: summary.distinctPayees is not an integer");
    }
    if (!Number.isInteger(derived.hostsSwept)) {
      problems.push("payee-sweep.generated.json: summary.hostsSwept / population.swept is not an integer");
    }
  } catch (error) {
    problems.push(`payee-sweep.generated.json: cannot read (${message(error)})`);
  }

  /* Certify this seller: the price must agree between the page constant and the x402 route. */
  try {
    const source = read(root, "apps/hosted/src/x402.ts");
    const start = source.indexOf('"POST /v1/intel402/seller": {');
    const end = start >= 0 ? source.indexOf("\n    },", start) : -1;
    const block = start >= 0 && end > start ? source.slice(start, end) : "";
    derived.sellerPriceX402 = /accepts:\s*paymentOptions\(cfg,\s*"([^"]+)"/.exec(block)?.[1] ?? null;
    if (!derived.sellerPriceX402) {
      problems.push('x402.ts: cannot read the price of "POST /v1/intel402/seller"');
    }
  } catch (error) {
    problems.push(`x402.ts: cannot read (${message(error)})`);
  }

  try {
    const source = read(root, "apps/console/src/lib/board-site.ts");
    derived.sellerPriceBoardSite = /export const INTEL402_SELLER_PRICE = "([^"]+)"/.exec(source)?.[1] ?? null;
    if (!derived.sellerPriceBoardSite) {
      problems.push("board-site.ts: cannot read INTEL402_SELLER_PRICE");
    }
  } catch (error) {
    problems.push(`board-site.ts: cannot read (${message(error)})`);
  }
  if (
    derived.sellerPriceX402 &&
    derived.sellerPriceBoardSite &&
    derived.sellerPriceX402 !== derived.sellerPriceBoardSite
  ) {
    problems.push(
      `seller certificate price disagrees: board-site.ts ${derived.sellerPriceBoardSite} vs x402.ts ${derived.sellerPriceX402}`,
    );
  }

  /* The key: 1,000 evaluations a day, and the keyed ask's own 1,000/day cap. */
  try {
    const source = read(root, "apps/hosted/src/free-tier.ts");
    derived.evaluationDailyLimit = Number(
      /export function consumeFreeTierCall\([\s\S]*?const limit = cfg\.dailyLimit \?\? (\d+);/.exec(source)?.[1] ?? NaN,
    );
    derived.askDailyLimit = Number(
      /export const X402_ASK_FREE_DAILY_LIMIT = (\d+);/.exec(source)?.[1] ?? NaN,
    );
    derived.askPath = /export const X402_ASK_FREE_PATH = "([^"]+)";/.exec(source)?.[1] ?? null;
    const comment = /Limit:\s*([\d,]+) evaluations a day/.exec(source)?.[1];
    derived.evaluationDailyLimitComment = comment ? Number(comment.replaceAll(",", "")) : NaN;

    if (!Number.isInteger(derived.evaluationDailyLimit)) {
      problems.push("free-tier.ts: cannot read consumeFreeTierCall's default daily limit");
    }
    if (!Number.isInteger(derived.askDailyLimit)) {
      problems.push("free-tier.ts: cannot read X402_ASK_FREE_DAILY_LIMIT");
    }
    if (!derived.askPath) {
      problems.push("free-tier.ts: cannot read X402_ASK_FREE_PATH");
    }
    if (
      Number.isInteger(derived.evaluationDailyLimitComment) &&
      derived.evaluationDailyLimitComment !== derived.evaluationDailyLimit
    ) {
      problems.push(
        `free-tier.ts: the comment says ${derived.evaluationDailyLimitComment} evaluations a day, the code defaults to ${derived.evaluationDailyLimit}`,
      );
    }
  } catch (error) {
    problems.push(`free-tier.ts: cannot read (${message(error)})`);
  }

  /* The published sentence must carry the same number and the per-instance unit. */
  try {
    const source = read(root, "apps/console/src/app/llms.txt/route.ts");
    const phrase = derived.evaluationDailyLimit
      ? `${formatNumber(derived.evaluationDailyLimit)} calls/day per Worker instance`
      : null;
    if (phrase && !source.includes(phrase)) {
      problems.push(`llms.txt route: does not state "${phrase}"`);
    }
  } catch (error) {
    problems.push(`llms.txt route: cannot read (${message(error)})`);
  }

  /* The keyed ask is free with a bearer key, at the path the free-tier module names. */
  try {
    const source = read(root, "apps/hosted/src/routes/intel402-ask.ts");
    if (derived.askPath && !source.includes(`routes.post("${derived.askPath}"`)) {
      problems.push(`intel402-ask.ts: does not mount routes.post("${derived.askPath}")`);
    }
    if (!/endpoint is free — no x402 challenge/i.test(source)) {
      problems.push("intel402-ask.ts: does not state the endpoint is free (no x402 challenge)");
    }
    if (!/Authorization: Bearer psk_/.test(source)) {
      problems.push("intel402-ask.ts: does not state the bearer psk_ key requirement");
    }
  } catch (error) {
    problems.push(`intel402-ask.ts: cannot read (${message(error)})`);
  }

  /* "one click, no session; the key is the account". */
  try {
    const source = read(root, "apps/console/src/app/developers/page.tsx");
    if (!/creates an anonymous key in one click/i.test(source)) {
      problems.push("developers/page.tsx: does not state the key is created in one click");
    }
    if (!/No session is required: the key is the account/.test(source)) {
      problems.push("developers/page.tsx: does not state 'No session is required: the key is the account'");
    }
  } catch (error) {
    problems.push(`developers/page.tsx: cannot read (${message(error)})`);
  }

  /* The keyed feed: 96 routes on 30 hosts. */
  try {
    const directory = JSON.parse(read(root, "apps/console/src/lib/directory.generated.json"));
    derived.directoryRoutes = directory?.counts?.resources;
    derived.directoryHosts = directory?.counts?.hosts;
    if (!Number.isInteger(derived.directoryRoutes)) {
      problems.push("directory.generated.json: counts.resources is not an integer");
    }
    if (!Number.isInteger(derived.directoryHosts)) {
      problems.push("directory.generated.json: counts.hosts is not an integer");
    }
  } catch (error) {
    problems.push(`directory.generated.json: cannot read (${message(error)})`);
  }

  /* The keyed feed: 230 addresses, and the 124 / 84 / 24 / 2 split. */
  try {
    const source = read(root, "apps/console/src/lib/lists.generated.ts");
    const start = source.indexOf("export const LISTS =");
    const objectStart = start >= 0 ? source.indexOf("{", start) : -1;
    const json = (objectStart >= 0 ? source.slice(objectStart) : "").replace(/\s*as const;\s*$/, "");
    const lists = JSON.parse(json);
    const coverage = lists?.coverage;
    if (!coverage) {
      problems.push("lists.generated.ts: no coverage object");
    } else {
      derived.listAddresses = coverage.numerator;
      const per = new Map((coverage.perList ?? []).map((list) => [list.id, list.count]));
      derived.listOfac = per.get("ofac");
      derived.listCircle = per.get("circleBlacklist");
      derived.listDrainers = per.get("drainers");
      derived.listNonReceivable = per.get("nonReceivable");
      for (const [label, value] of [
        ["coverage.numerator", derived.listAddresses],
        ["coverage.perList.ofac", derived.listOfac],
        ["coverage.perList.circleBlacklist", derived.listCircle],
        ["coverage.perList.drainers", derived.listDrainers],
        ["coverage.perList.nonReceivable", derived.listNonReceivable],
      ]) {
        if (!Number.isInteger(value)) problems.push(`lists.generated.ts: ${label} is not an integer`);
      }
      const uniqueSum = (coverage.perList ?? []).reduce(
        (sum, list) => sum + (list.uniqueContribution ?? list.count ?? 0),
        0,
      );
      if (Number.isInteger(derived.listAddresses) && uniqueSum !== derived.listAddresses) {
        problems.push(
          `lists.generated.ts: perList uniqueContribution sums to ${uniqueSum}, coverage.numerator is ${derived.listAddresses}`,
        );
      }
    }
  } catch (error) {
    problems.push(`lists.generated.ts: cannot read (${message(error)})`);
  }

  /* The keyed feed contract: ETag, change feed and per-key usage. */
  try {
    const source = read(root, "apps/console/src/lib/board-feed.ts");
    for (const [label, pattern] of [
      ["strong ETag on every JSON response", /strong `ETag` on every JSON response/],
      ["If-None-Match returning 304", /`If-None-Match` returning `304 Not Modified`/],
      ["change feed at /api/board/changes", /change feed at `\/api\/board\/changes`/],
      ["per-key usage rows", /per-key usage rows/],
    ]) {
      if (!pattern.test(source)) problems.push(`board-feed.ts: does not state the ${label}`);
    }
  } catch (error) {
    problems.push(`board-feed.ts: cannot read (${message(error)})`);
  }

  return { problems, derived };
}

function checkCertifySeller(feature, derived, problems) {
  const price = derived.sellerPriceX402 ?? derived.sellerPriceBoardSite;
  const payees = formatNumber(derived.distinctPayees);
  const hosts = formatNumber(derived.hostsSwept);
  const allowedPrices = new Set(price ? [price] : []);
  const allowedCounts = new Set([payees, hosts].filter(Boolean));

  for (const [where, value] of [
    ["post", feature.post],
    ["Numbers", feature.numbers],
  ]) {
    if (!value) continue;
    if (price && !value.includes(price)) {
      problems.push(`Feature 1: ${where} does not quote the committed seller price ${price}`);
    }
    if (payees && !value.includes(payees)) {
      problems.push(`Feature 1: ${where} does not quote the committed ${payees} distinct payees`);
    }
    for (const token of unknownTokens(value, CURRENCY, allowedPrices)) {
      problems.push(`Feature 1: ${where} says ${token}; the committed seller price is ${price ?? "unreadable"}`);
    }
    for (const token of unknownTokens(value, COMMA_NUMBER, allowedCounts)) {
      problems.push(
        `Feature 1: ${where} says ${token}; the committed payee-sweep counts are ${
          [...allowedCounts].join(" / ") || "unreadable"
        }`,
      );
    }
  }
}

function checkKey(feature, derived, problems) {
  const evaluation = formatNumber(derived.evaluationDailyLimit);
  const ask = formatNumber(derived.askDailyLimit);
  const allowedCounts = new Set([evaluation, ask].filter(Boolean));

  for (const [where, value] of [
    ["post", feature.post],
    ["Numbers", feature.numbers],
  ]) {
    if (!value) continue;
    if (evaluation && !value.includes(evaluation)) {
      problems.push(`Feature 2: ${where} does not quote the committed ${evaluation} evaluations/day`);
    }
    for (const token of unknownTokens(value, COMMA_NUMBER, allowedCounts)) {
      problems.push(
        `Feature 2: ${where} says ${token}; the committed free-tier counts are ${
          [...allowedCounts].join(" / ") || "unreadable"
        }`,
      );
    }
  }
  if (!/evaluation free tier/i.test(feature.post)) {
    problems.push("Feature 2: post does not say 'evaluation free tier'");
  }
  if (!/per Worker instance/i.test(feature.post)) {
    problems.push("Feature 2: post does not say 'per Worker instance'");
  }
  if (derived.askPath && !feature.post.includes(`POST ${derived.askPath}`)) {
    problems.push(`Feature 2: post does not say POST ${derived.askPath}`);
  }
}

function checkKeyedFeed(feature, derived, problems) {
  const routes = derived.directoryRoutes;
  const hosts = derived.directoryHosts;
  const addresses = derived.listAddresses;
  const split = [
    ["OFAC SDN", derived.listOfac],
    ["Circle USDC blacklist", derived.listCircle],
    ["drainers", derived.listDrainers],
    ["non-receivable", derived.listNonReceivable],
  ];
  const allowed = new Set(
    [routes, hosts, addresses, ...split.map(([, value]) => value)]
      .filter(Number.isInteger)
      .map(String),
  );
  const required = [routes, hosts, addresses].filter(Number.isInteger).map(String);

  for (const [where, value] of [
    ["post", feature.post],
    ["Numbers", feature.numbers],
  ]) {
    if (!value) continue;
    for (const number of required) {
      if (!new RegExp(`\\b${number}\\b`).test(value)) {
        problems.push(`Feature 3: ${where} does not quote the committed ${number}`);
      }
    }
    for (const token of unknownTokens(value, INTEGER, allowed)) {
      problems.push(
        `Feature 3: ${where} says ${token}; the committed feed counts are ${
          [...allowed].join(" / ") || "unreadable"
        }`,
      );
    }
  }
  const numbersLine = feature.numbers ?? "";
  for (const [label, value] of split) {
    if (Number.isInteger(value) && !new RegExp(`\\b${value}\\b`).test(numbersLine)) {
      problems.push(`Feature 3: Numbers does not quote ${label} ${value}`);
    }
  }
  for (const phrase of ["ETag", "change feed", "per-key usage"]) {
    if (!feature.post.includes(phrase)) {
      problems.push(`Feature 3: post does not say "${phrase}"`);
    }
  }
}

/**
 * Check the file (or a fixture string) against the committed sources.
 * Pure over `root` and `markdown`, so the test can break one thing at a time.
 */
export function evaluateFeaturePosts({ root = ROOT, markdown } = {}) {
  const problems = [];
  const text = markdown ?? read(root, POSTS_FILE);
  const features = parseFeaturePosts(text);
  const { problems: sourceProblems, derived } = deriveNumbers(root);
  problems.push(...sourceProblems);

  if (features.length !== 3) {
    problems.push(`expected exactly 3 feature posts, found ${features.length}`);
  }
  const ids = features.map((feature) => feature.id).join(",");
  if (features.length === 3 && ids !== "1,2,3") {
    problems.push(`expected Feature 1, Feature 2 and Feature 3 in order, found ${ids || "none"}`);
  }

  if (!/Ready for the Master to publish:\s*Feature 1\s*[—–-]\s*Certify this seller/i.test(text)) {
    problems.push("header must name Feature 1 — Certify this seller as ready for the Master to publish");
  }
  if (!/rule 14/i.test(text) || !/Master/i.test(text)) {
    problems.push("header must state that only the Master publishes (rule 14)");
  }
  if (!/this row posts nothing/i.test(text)) {
    problems.push("header must state that this row posts nothing");
  }

  for (const feature of features) {
    const title = EXPECTED_TITLES[feature.id];
    if (!title) {
      problems.push(`Feature ${feature.id}: unknown feature number`);
      continue;
    }
    if (!title.test(feature.title)) {
      problems.push(`Feature ${feature.id}: title "${feature.title}" does not match ${title}`);
    }
    if (!feature.post) {
      problems.push(`Feature ${feature.id}: no post text in a fenced block (or quoted paragraph)`);
      continue;
    }

    feature.chars = [...feature.post].length;
    if (feature.chars > MAX_CHARS) {
      problems.push(`Feature ${feature.id}: post is ${feature.chars} characters; the limit is ${MAX_CHARS}`);
    }
    if (!feature.numbers) problems.push(`Feature ${feature.id}: no Numbers: line`);
    if (feature.sourceLines.length === 0) problems.push(`Feature ${feature.id}: no Source: line`);

    if (feature.id === 1) {
      if (!feature.ready || !/^yes\b/i.test(feature.ready)) {
        problems.push("Feature 1: Ready: must say yes — it is the one post the Master should publish");
      }
    } else if (feature.ready && /^yes\b/i.test(feature.ready)) {
      problems.push(`Feature ${feature.id}: Ready: says yes, but only Feature 1 is ready for the Master`);
    }

    const paths = sourcePaths(feature);
    for (const path of paths) {
      if (!existsSync(join(root, path))) {
        problems.push(`Feature ${feature.id}: Source names a file that does not exist: ${path}`);
      }
    }
    for (const required of REQUIRED_SOURCES[feature.id] ?? []) {
      if (!paths.has(required)) {
        problems.push(`Feature ${feature.id}: Source omits the committed source ${required}`);
      }
    }

    if (feature.id === 1) checkCertifySeller(feature, derived, problems);
    else if (feature.id === 2) checkKey(feature, derived, problems);
    else if (feature.id === 3) checkKeyedFeed(feature, derived, problems);
  }

  return { problems, features, derived };
}

/** Read the live JSON and compare its counts with the committed numbers. Network failure is a note, not a failure. */
async function checkLive(derived, problems, notes) {
  const targets = [
    {
      url: "https://402board.com/directory.json",
      expected: {
        "counts.resources": derived.directoryRoutes,
        "counts.hosts": derived.directoryHosts,
      },
      fields: (data) => [
        ["counts.resources", data?.counts?.resources],
        ["counts.hosts", data?.counts?.hosts],
      ],
    },
    {
      url: "https://402board.com/lists.json",
      expected: {
        "counts.numerator": derived.listAddresses,
        "counts.perList.ofac": derived.listOfac,
        "counts.perList.circleBlacklist": derived.listCircle,
        "counts.perList.drainers": derived.listDrainers,
        "counts.perList.nonReceivable": derived.listNonReceivable,
      },
      fields: (data) => {
        const per = new Map((data?.counts?.perList ?? []).map((list) => [list.id, list.count]));
        return [
          ["counts.numerator", data?.counts?.numerator],
          ["counts.perList.ofac", per.get("ofac")],
          ["counts.perList.circleBlacklist", per.get("circleBlacklist")],
          ["counts.perList.drainers", per.get("drainers")],
          ["counts.perList.nonReceivable", per.get("nonReceivable")],
        ];
      },
    },
  ];

  for (const target of targets) {
    let data;
    try {
      const response = await fetch(target.url, {
        signal: AbortSignal.timeout(10_000),
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      data = await response.json();
    } catch (error) {
      notes.push(`live ${target.url}: unavailable (${message(error)}) — reported, not failed`);
      continue;
    }
    for (const [field, live] of target.fields(data)) {
      const committed = target.expected[field];
      if (!Number.isInteger(live)) {
        problems.push(`live ${target.url}: ${field} is not an integer (${JSON.stringify(live)})`);
        continue;
      }
      if (Number.isInteger(committed) && live !== committed) {
        problems.push(`live ${target.url}: ${field} = ${live}, committed ${committed}`);
      } else if (Number.isInteger(committed)) {
        notes.push(`live ${target.url}: ${field} = ${live} matches the committed count`);
      }
    }
  }
}

async function main(argv) {
  const live = argv.includes("--live");
  const result = evaluateFeaturePosts();
  const problems = [...result.problems];
  const notes = [];
  if (live) await checkLive(result.derived, problems, notes);

  for (const note of notes) console.log(`  note  ${note}`);
  if (problems.length === 0) {
    for (const feature of result.features) {
      console.log(`  ok    Feature ${feature.id} — ${feature.title}: ${feature.chars} characters`);
    }
    console.log(
      `\nx-feature-posts: clean (${result.features.length} posts, each <= ${MAX_CHARS} characters; numbers re-derived from the named committed files)`,
    );
    return 0;
  }
  for (const problem of problems) console.log(`  FAIL  ${problem}`);
  console.log(`\nx-feature-posts: ${problems.length} problem(s)`);
  return 1;
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

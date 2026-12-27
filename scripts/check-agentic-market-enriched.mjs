#!/usr/bin/env node
/**
 * #1914 — Agentic Market's `enriched` flag is its own admission decision, not the Bazaar curated list.
 *
 * R825 (read 2026-12-23): 8 of the 14 Bazaar curated hosts are enriched in the Agentic Market and 6 are not
 * (stableenrich, stablefinance, stableflare, stabletravel, rentcast.x402.paysponge.com,
 * wolframalpha.x402.paysponge.com); non-curated hosts are enriched too (paysponge.com, developers.rentcast.io,
 * products.wolframalpha.com, coinmarketcap.com). The flag is a per-service boolean from
 * https://api.agentic.market/v1/services (5,436 services, 73 enriched at the read) and a snapshot, not a live walk.
 *
 * The guard reads the committed capture AND the rendered copy:
 *   - a curated host may only be enriched if R825 says so, and an enriched-only host may never be labelled curated;
 *   - `curated` and `enriched` must stay separate labels on every row;
 *   - the disclosed counts and the four enriched-only hosts must agree with the data;
 *   - the sentence "not the Bazaar curated list" must be rendered wherever the flag is shown;
 *   - stableenrich.dev must stay curated:true / enriched:false.
 *
 *   node scripts/check-agentic-market-enriched.mjs [--root <dir>]
 *
 * Exit 0 every label agrees · 1 a label, count or disclaimer is wrong · 2 an input cannot be read.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  data: "apps/console/src/lib/agentic-market-enriched.generated.json",
  module: "apps/console/src/lib/agentic-market-enriched.ts",
  panel: "apps/console/src/components/AgenticMarketEnrichedPanel.tsx",
  page: "apps/console/src/app/directory/page.tsx",
};

/** The R825 measurement this capture is built from. The copy and the data are both checked against it. */
export const EXPECTED = {
  capturedOn: "2026-12-23",
  sourceName: "Agentic Market API",
  sourceKind: "per-service bool",
  sourceUrl: "https://api.agentic.market/v1/services",
  servicesAtRead: 5436,
  enrichedAtRead: 73,
  curatedHosts: 14,
  curatedEnriched: 8,
  curatedNotEnriched: 6,
  curatedEnrichedHosts: [
    "api.exa.ai",
    "api.nansen.ai",
    "api.messari.io",
    "api.zerion.io",
    "blockrun.ai",
    "pro-api.coingecko.com",
    "pro-api.coinmarketcap.com",
    "stableupload.dev",
  ],
  curatedNotEnrichedHosts: [
    "stableenrich.dev",
    "stablefinance.dev",
    "stableflare.dev",
    "stabletravel.dev",
    "rentcast.x402.paysponge.com",
    "wolframalpha.x402.paysponge.com",
  ],
  /** Hosts R825 found enriched that are not one of the 14 Bazaar curated host strings. */
  marketOnlyHosts: ["paysponge.com", "developers.rentcast.io", "products.wolframalpha.com", "coinmarketcap.com"],
  curatedAliases: {
    "api.zerion.io": "developers.zerion.io",
    "pro-api.coinmarketcap.com": "coinmarketcap.com",
  },
  requesters: [
    { name: "checkpoint402", host: "api.checkpoint402.com" },
    { name: "lrsinteractive", host: "api.lrsinteractive.co" },
    { name: "paystage", host: "api.paystage.xyz" },
    { name: "cryptyx", host: "cryptyx.ai" },
    { name: "rent.slyd.ai", host: "rent.slyd.ai" },
  ],
  requestersNotFound: 3,
};

/** The required disclaimer sentence, derived from the data. A copy literal that disagrees is a failure. */
export function expectedDisclosure(data) {
  return (
    `enriched — Agentic Market's own flag, not the Bazaar curated list: ` +
    `${data.counts.curatedEnriched} of ${data.counts.curatedHosts} curated hosts enriched, ` +
    `${data.counts.curatedNotEnriched} not; non-curated hosts enriched too (` +
    `${data.marketOnlyEnriched.map((row) => row.host).join(", ")}). ` +
    `Source: ${data.source.name}, ${data.source.kind}, read ${data.source.readOn}.`
  );
}

const DISCLAIMER = "not the Bazaar curated list";

/** Phrases that make the two sets the same thing. A correct disclaimer contains "not", so these stay equality-only. */
const BANNED_COPY = [
  /enriched\s+(?:is|means|=)\s+(?:the\s+)?(?:bazaar\s+)?curated/i,
  /curated\s+(?:list\s+)?(?:is|means|=)\s+(?:the\s+)?enriched\s+list/i,
  /the\s+curated\s+list\s+is\s+(?:the\s+)?enriched/i,
  /the\s+enriched\s+list\s+is\s+(?:the\s+)?curated/i,
  /curated\s*=\s*enriched/i,
  /enriched\s*=\s*curated/i,
  /curated\s+and\s+enriched\s+are\s+the\s+same/i,
  /same\s+admission\s+decision/i,
];

function extractStringConstant(source, name) {
  const match = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(source);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One `curated` and one `enriched` label per row, and a check that the labels are the two halves of `enrichedFlags`. */
function checkLabels(moduleSource, panelSource, problems) {
  if (!/curated\s*:\s*\$\{/.test(moduleSource) || !/enriched\s*:\s*\$\{/.test(moduleSource)) {
    problems.push("the flag helper no longer emits a separate `curated: yes/no` and `enriched: yes/no` label");
  }
  if (!panelSource.includes("enrichedFlags(")) {
    problems.push("the panel does not label rows through enrichedFlags(), so a row can lose one of the two flags");
  }
}

export function evaluateAgenticMarketEnriched({ data, moduleSource, panelSource, pageSource }) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!data || typeof data !== "object") {
    return { ok: false, problems: ["the committed capture is not an object"] };
  }
  const curated = Array.isArray(data.curatedHosts) ? data.curatedHosts : [];
  const marketOnly = Array.isArray(data.marketOnlyEnriched) ? data.marketOnlyEnriched : [];
  const requesters = Array.isArray(data.requesters) ? data.requesters : [];
  const counts = data.counts ?? {};
  const source = data.source ?? {};

  // --- the measurement and its provenance -------------------------------------------------
  if (source.name !== EXPECTED.sourceName) fail(`source.name is ${JSON.stringify(source.name)}, expected "${EXPECTED.sourceName}"`);
  if (source.kind !== EXPECTED.sourceKind) fail(`source.kind is ${JSON.stringify(source.kind)}, expected "${EXPECTED.sourceKind}"`);
  if (source.url !== EXPECTED.sourceUrl) fail(`source.url is ${JSON.stringify(source.url)}, expected "${EXPECTED.sourceUrl}"`);
  if (source.readOn !== EXPECTED.capturedOn) fail(`source.readOn is ${JSON.stringify(source.readOn)}, expected ${EXPECTED.capturedOn}`);
  if (data.capturedOn !== EXPECTED.capturedOn) fail(`capturedOn is ${JSON.stringify(data.capturedOn)}, expected ${EXPECTED.capturedOn}`);
  if (!/snapshot/i.test(String(source.note ?? "")) || !/not a live walk/i.test(String(source.note ?? ""))) {
    fail("the capture does not say it is a snapshot and not a live walk");
  }
  if (counts.servicesAtRead !== EXPECTED.servicesAtRead) fail(`servicesAtRead is ${counts.servicesAtRead}, expected ${EXPECTED.servicesAtRead}`);
  if (counts.enrichedAtRead !== EXPECTED.enrichedAtRead) fail(`enrichedAtRead is ${counts.enrichedAtRead}, expected ${EXPECTED.enrichedAtRead}`);

  // --- each row's own two flags -----------------------------------------------------------
  const curatedByHost = new Map(curated.map((row) => [row.host, row]));
  const enrichedCurated = new Set(EXPECTED.curatedEnrichedHosts);
  const notEnrichedCurated = new Set(EXPECTED.curatedNotEnrichedHosts);

  for (const host of [...EXPECTED.curatedEnrichedHosts, ...EXPECTED.curatedNotEnrichedHosts]) {
    const row = curatedByHost.get(host);
    if (!row) {
      fail(`curated host "${host}" is missing from the capture`);
      continue;
    }
    const shouldBeEnriched = enrichedCurated.has(host);
    if (row.curated !== true) fail(`curated host "${host}" is labelled curated:${String(row.curated)}`);
    if (row.enriched !== shouldBeEnriched) {
      fail(
        `curated host "${host}" is labelled enriched:${String(row.enriched)}; R825 says enriched:${shouldBeEnriched}` +
          (shouldBeEnriched ? "" : " (a curated row must not claim enrichment)"),
      );
    }
  }
  for (const row of curated) {
    if (row.curated !== true) fail(`row "${row.host}" is in curatedHosts but is labelled curated:${String(row.curated)}`);
    if (!enrichedCurated.has(row.host) && !notEnrichedCurated.has(row.host)) {
      fail(`unexpected host "${row.host}" in curatedHosts; the R825 curated list is 14 named hosts`);
    }
  }

  const marketOnlyByHost = new Map(marketOnly.map((row) => [row.host, row]));
  for (const host of EXPECTED.marketOnlyHosts) {
    const row = marketOnlyByHost.get(host);
    if (!row) {
      fail(`enriched-only host "${host}" is missing from marketOnlyEnriched`);
      continue;
    }
    if (row.enriched !== true) fail(`enriched-only host "${host}" is labelled enriched:${String(row.enriched)}`);
    if (row.curated !== false) {
      fail(`enriched-only host "${host}" is labelled curated:${String(row.curated)} — an enriched row must not claim curation`);
    }
  }
  for (const row of marketOnly) {
    if (row.curated !== false) {
      fail(`enriched-only host "${row.host}" is labelled curated:${String(row.curated)} — an enriched row must not claim curation`);
    }
    if (row.enriched !== true) fail(`row "${row.host}" is in marketOnlyEnriched but is labelled enriched:${String(row.enriched)}`);
    if (curatedByHost.has(row.host)) fail(`host "${row.host}" appears in both curatedHosts and marketOnlyEnriched`);
  }
  for (const host of EXPECTED.marketOnlyHosts) {
    const row = marketOnlyByHost.get(host);
    if (host === "coinmarketcap.com" && row && !/pro-api\.coinmarketcap\.com/.test(String(row.note ?? ""))) {
      fail("coinmarketcap.com does not say it is the Agentic Market host for the curated pro-api.coinmarketcap.com row");
    }
  }

  for (const [host, marketHost] of Object.entries(EXPECTED.curatedAliases)) {
    const row = curatedByHost.get(host);
    if (row && row.agenticMarketHost !== marketHost) {
      fail(`curated host "${host}" should name agenticMarketHost "${marketHost}", got ${JSON.stringify(row.agenticMarketHost)}`);
    }
  }

  // stableenrich.dev is the fixture this row exists for.
  const stableenrich = curatedByHost.get("stableenrich.dev");
  if (!stableenrich) fail('stableenrich.dev is missing from curatedHosts (it must render curated:yes / enriched:no)');
  else if (stableenrich.curated !== true || stableenrich.enriched !== false) {
    fail(`stableenrich.dev must be curated:true / enriched:false, got curated:${String(stableenrich.curated)} / enriched:${String(stableenrich.enriched)}`);
  }

  // --- requesters -------------------------------------------------------------------------
  if (requesters.length !== EXPECTED.requesters.length) {
    fail(`requesters has ${requesters.length} rows, expected ${EXPECTED.requesters.length}`);
  }
  for (const expected of EXPECTED.requesters) {
    const row = requesters.find((candidate) => candidate.name === expected.name);
    if (!row) {
      fail(`requester "${expected.name}" is missing from the capture`);
      continue;
    }
    if (row.host !== expected.host) fail(`requester "${expected.name}" has host ${JSON.stringify(row.host)}, expected "${expected.host}"`);
    if (row.curated !== false) fail(`requester "${expected.name}" is labelled curated:${String(row.curated)}`);
    if (row.enriched !== false) fail(`requester "${expected.name}" is labelled enriched:${String(row.enriched)}; R825 found enriched:false`);
  }
  if (!Array.isArray(data.requestersNotFound) || data.requestersNotFound.length !== EXPECTED.requestersNotFound) {
    fail(`requestersNotFound has ${Array.isArray(data.requestersNotFound) ? data.requestersNotFound.length : "no"} rows, expected ${EXPECTED.requestersNotFound}`);
  }

  // --- the counts in the data and in the copy ---------------------------------------------
  const derived = {
    curatedHosts: curated.length,
    curatedEnriched: curated.filter((row) => row.enriched === true).length,
    curatedNotEnriched: curated.filter((row) => row.enriched === false).length,
    marketOnlyEnriched: marketOnly.length,
  };
  for (const [field, value] of Object.entries(derived)) {
    if (counts[field] !== value) fail(`counts.${field} is ${counts[field]}, but the rows give ${value}`);
  }
  if (derived.curatedHosts !== EXPECTED.curatedHosts) fail(`the capture has ${derived.curatedHosts} curated hosts, expected ${EXPECTED.curatedHosts}`);
  if (derived.curatedEnriched !== EXPECTED.curatedEnriched) fail(`the capture has ${derived.curatedEnriched} enriched curated hosts, expected ${EXPECTED.curatedEnriched}`);
  if (derived.curatedNotEnriched !== EXPECTED.curatedNotEnriched) fail(`the capture has ${derived.curatedNotEnriched} curated hosts not enriched, expected ${EXPECTED.curatedNotEnriched}`);
  if (derived.marketOnlyEnriched !== EXPECTED.marketOnlyHosts.length) fail(`the capture has ${derived.marketOnlyEnriched} enriched-only hosts, expected ${EXPECTED.marketOnlyHosts.length}`);

  const disclosure = extractStringConstant(moduleSource, "ENRICHED_DISCLOSURE");
  if (disclosure === null) {
    fail("the module has no committed ENRICHED_DISCLOSURE string");
  } else {
    const expected = expectedDisclosure(data);
    if (disclosure !== expected) {
      fail(`the disclaimer copy disagrees with the data: expected ${JSON.stringify(expected)}, got ${JSON.stringify(disclosure)}`);
    }
    if (!disclosure.includes(DISCLAIMER)) {
      fail('the disclaimer is missing "not the Bazaar curated list"');
    }
  }

  // --- the rendered panel and the directory page ------------------------------------------
  if (!/\{\s*ENRICHED_DISCLOSURE\s*\}/.test(panelSource)) {
    fail("the panel does not render the ENRICHED_DISCLOSURE sentence");
  }
  if (!/Snapshot,\s*not a live walk/i.test(panelSource)) {
    fail("the panel does not say the capture is a snapshot, not a live walk");
  }
  if (!panelSource.includes("servicesAtRead") || !panelSource.includes("enrichedAtRead")) {
    fail("the panel does not show the number of services and the number enriched at the read");
  }
  if (!panelSource.includes("data.curatedHosts") || !panelSource.includes("data.marketOnlyEnriched") || !panelSource.includes("data.requesters")) {
    fail("the panel does not render the curated rows, the enriched-only rows and the requester rows");
  }
  checkLabels(moduleSource, panelSource, problems);

  for (const source of [moduleSource, panelSource, pageSource]) {
    for (const pattern of BANNED_COPY) {
      const match = pattern.exec(source);
      if (match) fail(`copy equates enrichment with curation: ${JSON.stringify(match[0])}`);
    }
  }
  for (const host of EXPECTED.marketOnlyHosts) {
    const line = new RegExp(`\\b${escapeRegExp(host)}\\b[^\\n]{0,200}curated:\\s*yes`, "i");
    if (line.test(panelSource) || line.test(moduleSource)) {
      fail(`copy labels the enriched-only host "${host}" curated:yes`);
    }
  }
  for (const host of EXPECTED.curatedNotEnrichedHosts) {
    const line = new RegExp(`\\b${escapeRegExp(host)}\\b[^\\n]{0,200}enriched:\\s*yes`, "i");
    if (line.test(panelSource) || line.test(moduleSource)) {
      fail(`copy labels the curated host "${host}" enriched:yes`);
    }
  }

  if (!pageSource.includes("AgenticMarketEnrichedPanel")) {
    fail("the directory page does not import the enriched panel");
  } else if (!/<AgenticMarketEnrichedPanel\b/.test(pageSource)) {
    fail("the directory page imports the enriched panel but does not render it");
  }

  return { ok: problems.length === 0, problems, derived };
}

function readInputs(root) {
  const read = (relative) => readFileSync(resolve(root, relative), "utf8");
  const data = JSON.parse(read(FILES.data));
  return {
    data,
    moduleSource: read(FILES.module),
    panelSource: read(FILES.panel),
    pageSource: read(FILES.page),
  };
}

function main() {
  const args = process.argv.slice(2);
  const rootFlag = args.indexOf("--root");
  const root = rootFlag >= 0 && args[rootFlag + 1] ? resolve(args[rootFlag + 1]) : DEFAULT_ROOT;

  let inputs;
  try {
    inputs = readInputs(root);
  } catch (error) {
    console.error(`agentic-market-enriched: cannot read the capture or copy: ${error.message}`);
    process.exit(2);
  }

  const result = evaluateAgenticMarketEnriched(inputs);
  if (result.problems.length > 0) {
    for (const problem of result.problems) console.error(`  FAIL  ${problem}`);
    console.error(`agentic-market-enriched: FAIL — ${result.problems.length} problem(s)`);
    process.exit(1);
  }

  console.log(
    `  ok    enriched is labelled as Agentic Market's own flag: ${result.derived.curatedEnriched} of ${result.derived.curatedHosts} curated hosts enriched, ` +
      `${result.derived.curatedNotEnriched} not; ${result.derived.marketOnlyEnriched} enriched-only hosts; stableenrich.dev curated:yes/enriched:no`,
  );
  process.exit(0);
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();

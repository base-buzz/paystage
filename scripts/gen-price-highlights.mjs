#!/usr/bin/env node
/**
 * Generate the price-page highlights (#958): the pass cap and the three cheapest endpoints.
 *
 * Two figures, both derived at build time and never typed on the page:
 *
 *  - `passCap` — read from the committed demo pass archive by `scripts/lib/pass-cap.mjs`, whose source
 *    date is the date that archive last changed in git;
 *  - `cheapest` — the three lowest quoted prices in the seller document `deriveX402Sellers` builds from
 *    `provider-resources.generated.json` and `market-chain-split-addresses.json` (#956), selected by
 *    `cheapestSellers` with ties broken by host. The `url`/`method` beside each row is a lookup in the
 *    same price artefact, never a second price source.
 *
 *   node scripts/gen-price-highlights.mjs          # write
 *   node scripts/gen-price-highlights.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 out of step or a figure missing · 2 an input is unreadable.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { derivePassCap, PASS_ARCHIVE_FILE, validatePassCap } from "./lib/pass-cap.mjs";
import {
  CAP_FILE,
  PAY_PAIRS_FILE,
  PRICES_FILE,
  cheapestSellers,
  deriveX402Sellers,
} from "./lib/x402-sellers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/price-highlights.generated.json");
const CHECK = process.argv.includes("--check");
const LIMIT = 3;

function fail(code, message) {
  console.error(`price-highlights: ${message}`);
  process.exit(code);
}

function readJson(relative) {
  const path = join(ROOT, relative);
  if (!existsSync(path)) fail(2, `no committed artefact at ${relative}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `unreadable ${relative} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readBytes(relative) {
  const path = join(ROOT, relative);
  if (!existsSync(path)) fail(2, `no committed artefact at ${relative}`);
  return readFileSync(path);
}

/**
 * The date the archive last changed, from git. A build with no git history cannot date the figure, and
 * an undated cap is exactly the thing this page is not allowed to print — so it is a hard failure, not
 * a fallback to the wall clock.
 */
function committedOn(relative) {
  let output = "";
  try {
    output = execFileSync("git", ["log", "-1", "--format=%cs", "--", relative], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    fail(2, `git could not read the commit date of ${relative} — refusing to date the cap from the wall clock`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(output)) {
    fail(2, `git has no commit date for ${relative} (got ${JSON.stringify(output)}) — untracked files are not a committed source`);
  }
  return output;
}

const prices = readJson(PRICES_FILE);
const payPairs = readJson(PAY_PAIRS_FILE);
const observatory = readJson(CAP_FILE);
const archiveDate = committedOn(PASS_ARCHIVE_FILE);

let derived;
try {
  derived = deriveX402Sellers({ prices, payPairs, observatory });
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}

let passCap;
try {
  passCap = derivePassCap({ archive: readBytes(PASS_ARCHIVE_FILE), committedOn: archiveDate });
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}
const passProblems = validatePassCap(passCap);
if (passProblems.length > 0) fail(1, `the pass cap is not renderable:\n  ${passProblems.join("\n  ")}`);

const byHost = new Map(
  (prices.providers ?? [])
    .filter((provider) => typeof provider?.host === "string")
    .map((provider) => [provider.host.trim().toLowerCase(), provider]),
);

let cheapest;
try {
  cheapest = cheapestSellers(derived, LIMIT).map((seller) => {
    const provider = byHost.get(String(seller.host).trim().toLowerCase());
    if (!provider) fail(1, `${seller.host} has a price in the seller document but no row in ${PRICES_FILE}`);
    return {
      rank: seller.rank,
      host: seller.host,
      name: seller.name,
      priceUsd: seller.priceUsd,
      priceText: seller.priceText,
      chain: seller.chain,
      asset: seller.asset,
      payTo: seller.payTo,
      url: provider.url ?? null,
      method: provider.method ?? null,
      path: provider.path ?? null,
      priceAsOf: prices.source?.detailReadOn ?? null,
      payPairAsOf: payPairs.generatedAt ?? null,
    };
  });
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}

const document = {
  schema: "paystage-price-highlights/v1",
  sources: {
    prices: {
      file: PRICES_FILE,
      capturedOn: prices.source?.capturedOn ?? null,
      detailReadOn: prices.source?.detailReadOn ?? null,
    },
    payPairs: {
      file: PAY_PAIRS_FILE,
      generatedAt: payPairs.generatedAt ?? null,
    },
    passCap: {
      file: PASS_ARCHIVE_FILE,
      committedOn: passCap.pass.committedOn,
    },
  },
  selection:
    "The three cheapest sellers in the derivation that /.well-known/x402 uses (#956), ascending by quoted price; a tie is broken by host in code-unit order so the list is deterministic. Each row's chain and asset come from the seller's own 402 pay pair, never from a second source.",
  passCap,
  cheapest,
};

const serialised = `${JSON.stringify(document, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `no generated document at ${OUT} — run node scripts/gen-price-highlights.mjs`);
  if (readFileSync(OUT, "utf8") !== serialised) {
    fail(1, "the generated highlights drifted from their source artefacts — run node scripts/gen-price-highlights.mjs");
  }
  console.log(
    `price-highlights: pass cap ${passCap.caps.map((cap) => `${cap.amountText} ${cap.label}`).join(" · ")} ` +
      `(archive ${passCap.pass.committedOn}); ${cheapest.length} cheapest endpoint(s) in step with ${PRICES_FILE} and ${PAY_PAIRS_FILE}`,
  );
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, serialised);
console.log(
  `price-highlights: wrote the pass cap and ${cheapest.length} cheapest endpoint(s) to apps/console/src/lib/price-highlights.generated.json`,
);

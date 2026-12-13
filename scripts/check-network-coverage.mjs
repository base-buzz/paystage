#!/usr/bin/env node
/**
 * #690's guard: every published market figure names the networks it covers, and no copy calls a
 * multi-chain number the Base market.
 *
 * The defect: the observatory's dollar figure is defined as "USDC transfers to payout addresses, all
 * networks", yet it was published under a 402board header that said "Base mainnet · USDC". R60 showed
 * a three-chain count reproducing bitrefill's weekly transfers where Base alone projected 112.
 *
 * Checked, all static and **no network**:
 *
 *  1. the committed observatory row still defines transfers as "all networks";
 *  2. the x402 share's committed asset network is still `eip155:8453` (Base only, #683);
 *  3. every figure id in `PUBLISHED_FIGURES` has a `data-network-coverage` label on its surface;
 *  4. no surface says "Base market", and the aggregate is labelled multi-chain;
 *  5. the split is stated and says it is not derivable from this capture;
 *  6. the R57 top-20 probe amounts are the committed research bytes;
 *  7. intel402 labels its prices Base only and its origins/liveness coverage unstated;
 *  8. the model reads the committed JSON rather than hard-coding the answer.
 *
 *   node scripts/check-network-coverage.mjs
 *
 * Exit 0 every figure carries its coverage · 1 a label is missing or a Base claim is unattached · 2 a source file is unreadable.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { auditNetworkCoverage } from "./lib/network-coverage.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => {
  const full = join(ROOT, path);
  if (!existsSync(full)) throw new Error(`missing: ${path}`);
  return readFileSync(full, "utf8");
};

const INTEL_DIR = join(ROOT, "apps/intel402");
const htmlFiles = readdirSync(INTEL_DIR).filter((name) => name.endsWith(".html"));

let files;
try {
  files = {
    observatoryJson: read("apps/console/src/lib/market-observatory.generated.json"),
    x402Json: read("apps/console/src/lib/x402-share.generated.json"),
    networkModel: read("apps/console/src/lib/network-coverage.ts"),
    figureRegister: read("apps/console/src/lib/figure-register.generated.json"),
    lab:
      read("apps/console/src/components/MarketObservatoryPanel.tsx") +
      "\n" +
      read("apps/console/src/components/X402ShareFigure.tsx"),
    board: read("apps/console/src/components/board-site/MarketSections.tsx"),
    intel402: htmlFiles.map((name) => read(`apps/intel402/${name}`)).join("\n"),
    research: read("docs/research/r57-chain-coverage.md"),
    listings: read("apps/console/src/lib/listings.ts"),
    organic: read("apps/console/src/lib/market-organic.ts"),
    pricedIntel402Pages: ["seller.html", "category.html", "cost.html", "pricing.html", "quickstart.html"],
  };
} catch (error) {
  console.error(`network-coverage: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const problems = auditNetworkCoverage(files);

if (problems.length > 0) {
  console.error("network-coverage problems:");
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

console.log(
  `network-coverage: ${files.pricedIntel402Pages.length} priced intel402 pages, the lab aggregate (multi-chain) and the x402 share (Base only) all carry their labels; no "Base market" copy.`,
);

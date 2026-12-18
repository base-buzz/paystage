#!/usr/bin/env node
/**
 * #690 / #1558 guard: every published market figure names the networks it covers, and no copy
 * calls the source-reported, chain-undocumented field a Base-only or chain-complete market total.
 *
 * #1558: the observatory's 7-day field is source-reported, chain undocumented. Its own income
 * sentence is Base (`https://logicnodes.io/observatory`, read 2026-12-12), `transfers7d`'s event and
 * chain are undocumented (R256), and four of the 681 tail payees reported at 0 have an Arbitrum or
 * Optimism receipt (R452). The retired all-networks label must not return.
 *
 * Checked, all static and **no network**:
 *
 *  1. the committed observatory definitions quote the source's Base sentence, label transfers7d
 *     source-reported/chain undocumented, and never say all networks (source series and generated);
 *  2. the x402 share's committed asset network is still `eip155:8453` (Base only, #683);
 *  3. every figure id in `PUBLISHED_FIGURES` has a `data-network-coverage` label on its surface;
 *  4. no surface says "Base market", and the aggregate is labelled source-reported/chain undocumented;
 *  5. no public surface for transfers7d/income carries the retired all-networks phrase;
 *  6. the market and chain-split panels state the source's Base sentence and the unread chains;
 *  7. the split is stated and says it is not derivable from this capture;
 *  8. the R57 top-20 probe amounts are the committed research bytes;
 *  9. intel402 labels its prices Base only and its origins/liveness coverage unstated;
 * 10. the model reads the committed JSON rather than hard-coding the answer.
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
    observatorySourceJson: read("apps/console/src/lib/market-observatory.source.json"),
    x402Json: read("apps/console/src/lib/x402-share.generated.json"),
    networkModel: read("apps/console/src/lib/network-coverage.ts"),
    figureRegister: read("apps/console/src/lib/figure-register.generated.json"),
    lab:
      read("apps/console/src/components/MarketObservatoryPanel.tsx") +
      "\n" +
      read("apps/console/src/components/X402ShareFigure.tsx"),
    board: read("apps/console/src/components/board-site/MarketSections.tsx"),
    chainSplit: read("apps/console/src/app/market/chain-split/page.tsx"),
    intel402: htmlFiles.map((name) => read(`apps/intel402/${name}`)).join("\n"),
    // #1558: docs/research is private since 7ee4d890; keep the probe-bytes check when the
    // research tree is mounted (ops/dev), and do not fail the public checkout on its absence.
    research: existsSync(join(ROOT, "docs/research/r57-chain-coverage.md"))
      ? read("docs/research/r57-chain-coverage.md")
      : null,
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
  `network-coverage: ${files.pricedIntel402Pages.length} priced intel402 pages, the lab aggregate (source-reported, chain undocumented) and the x402 share (Base only) all carry their labels; no retired all-networks wording, no "Base market" copy.`,
);

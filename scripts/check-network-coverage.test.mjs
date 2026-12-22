#!/usr/bin/env node
/**
 * #690's negative cases: prove the network-coverage guard fails when it should.
 *
 * Runs the pure audit against the real committed bytes, then against doctored copies. A guard that
 * has never been seen red is a riddle, not a gate (#17).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { auditNetworkCoverage } from "./lib/network-coverage.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const INTEL = join(ROOT, "apps/intel402");

function realFiles() {
  return {
    observatoryJson: read("apps/console/src/lib/market-observatory.generated.json"),
    observatorySourceJson: read("apps/console/src/lib/market-observatory.source.json"),
    x402Json: read("apps/console/src/lib/x402-share.generated.json"),
    networkModel: read("apps/console/src/lib/network-coverage.ts"),
    lab:
      read("apps/console/src/components/MarketObservatoryPanel.tsx") +
      "\n" +
      read("apps/console/src/components/X402ShareFigure.tsx"),
    board: read("apps/console/src/components/board-site/MarketSections.tsx"),
    chainSplit: read("apps/console/src/app/market/chain-split/page.tsx"),
    intel402: readdirSync(INTEL)
      .filter((name) => name.endsWith(".html"))
      .map((name) => read(`apps/intel402/${name}`))
      .join("\n"),
    research: existsSync(join(ROOT, "docs/research/r57-chain-coverage.md"))
      ? read("docs/research/r57-chain-coverage.md")
      : null,
    figureRegister: read("apps/console/src/lib/figure-register.generated.json"),
    listings: read("apps/console/src/lib/listings.ts"),
    organic: read("apps/console/src/lib/market-organic.ts"),
    pricedIntel402Pages: ["seller.html", "category.html", "cost.html", "pricing.html", "quickstart.html"],
  };
}

test("the committed surfaces pass", () => {
  assert.deepEqual(auditNetworkCoverage(realFiles()), []);
});

test("a figure that loses its coverage label fails", () => {
  const files = realFiles();
  files.board = files.board.replace('data-network-coverage="board.income"', 'data-network-coverage="removed"');
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => p.includes("board.income")), problems.join("\n"));
});

test("a reattached Base market claim on the aggregate fails", () => {
  const files = realFiles();
  files.lab += "\n<p>Settlements on Base market.</p>";
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /Base market/i.test(p)), problems.join("\n"));
});

test("a retired all-networks definition on a source row fails", () => {
  const files = realFiles();
  const rows = files.observatorySourceJson
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const latest = rows[rows.length - 1];
  latest.definitions.transfers7d = "USDC transfers to payout addresses, all networks, not x402 calls";
  files.observatorySourceJson = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /all networks/i.test(p)), problems.join("\n"));
});

test("a definition that omits the source's Base sentence and chain-undocumented label fails", () => {
  const files = realFiles();
  files.observatoryJson = JSON.stringify({
    income7dUsd: {
      definitions: {
        transfers7d: "USDC on Base",
        income7dUsd: "per payout address",
      },
    },
  });
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /Base sentence/i.test(p)), problems.join("\n"));
  assert.ok(problems.some((p) => /source-reported, chain undocumented/i.test(p)), problems.join("\n"));
});

test("the retired phrase returning to a public surface fails", () => {
  const files = realFiles();
  files.board += "\n<p>Settlements are multi-chain (all networks).</p>";
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /retired "all networks"/i.test(p)), problems.join("\n"));
});

test("a market panel that drops the observatory coverage statement fails", () => {
  const files = realFiles();
  files.lab = files.lab.replaceAll("COMMITTED_OBSERVATORY_COVERAGE.statement", "REMOVED");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /does not render the observatory network-coverage statement/i.test(p)), problems.join("\n"));
});

test("a chain-split panel without the Base sentence and unread-chain note fails", () => {
  const files = realFiles();
  files.chainSplit = files.chainSplit.replaceAll("OBSERVATORY_TRANSFERS7D_NOTE", "REMOVED");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /chain-split: the panel does not render/i.test(p)), problems.join("\n"));
});

test("an x402 share measured off Base fails the Base-only label", () => {
  const files = realFiles();
  files.x402Json = JSON.stringify({ asset: { network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" } });
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /eip155:8453/.test(p)), problems.join("\n"));
});

test("a missing Base-only price label on intel402 fails", () => {
  const files = realFiles();
  files.intel402 = files.intel402.replace(/Base only/g, "Base");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /Base only/.test(p)), problems.join("\n"));
});

test("a split amount that drifts from the committed probe fails", () => {
  const files = realFiles();
  files.research = (files.research ?? "92,633.79 45,007.71 28,243.83 19,354.62").replaceAll("92,633.79", "92,643.79");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /92,633\.79/.test(p)), problems.join("\n"));
});

test("a null research field is tolerated for the public checkout, but an unreadable one is not", () => {
  const files = realFiles();
  files.research = null;
  assert.deepEqual(auditNetworkCoverage(files), []);
  files.research = undefined;
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => p.includes("research is unreadable")), problems.join("\n"));
});

test("an unreadable source fails rather than passing", () => {
  const files = realFiles();
  files.board = undefined;
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => p.includes("board is unreadable")), problems.join("\n"));
});

test("a figure that loses its data-figure fails the register check (#1101)", () => {
  const files = realFiles();
  files.lab = files.lab.replace(' data-figure="observatory.income"', "");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => p.includes("observatory.income") && p.includes("data-figure")), problems.join("\n"));
});

test("a data-figure that is not in the register fails (#1101)", () => {
  const files = realFiles();
  files.board = files.board.replace('data-figure="board.index7d"', 'data-figure="board.unregistered"');
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => p.includes("board.unregistered") && p.includes("not in the figures register")), problems.join("\n"));
});

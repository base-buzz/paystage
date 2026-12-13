#!/usr/bin/env node
/**
 * #690's negative cases: prove the network-coverage guard fails when it should.
 *
 * Runs the pure audit against the real committed bytes, then against doctored copies. A guard that
 * has never been seen red is a riddle, not a gate (#17).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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
    x402Json: read("apps/console/src/lib/x402-share.generated.json"),
    networkModel: read("apps/console/src/lib/network-coverage.ts"),
    lab:
      read("apps/console/src/components/MarketObservatoryPanel.tsx") +
      "\n" +
      read("apps/console/src/components/X402ShareFigure.tsx"),
    board: read("apps/console/src/components/board-site/MarketSections.tsx"),
    intel402: readdirSync(INTEL)
      .filter((name) => name.endsWith(".html"))
      .map((name) => read(`apps/intel402/${name}`))
      .join("\n"),
    research: read("docs/research/r57-chain-coverage.md"),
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

test("a reattached Base claim on the multi-chain aggregate fails", () => {
  const files = realFiles();
  files.lab += "\n<p>Settlements on Base market.</p>";
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /Base market/i.test(p)), problems.join("\n"));
});

test("an observatory definition that stops saying all networks fails", () => {
  const files = realFiles();
  files.observatoryJson = JSON.stringify({ income7dUsd: { definitions: { transfers7d: "USDC on Base" } } });
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /all networks/i.test(p)), problems.join("\n"));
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
  files.research = files.research.replaceAll("92,633.79", "92,643.79");
  const problems = auditNetworkCoverage(files);
  assert.ok(problems.some((p) => /92,633\.79/.test(p)), problems.join("\n"));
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

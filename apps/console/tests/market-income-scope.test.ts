import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { IncomeScopePanel } from "@/components/IncomeScopePanel";
import {
  INCOME_SCOPE,
  baseLabelProblem,
  chainCell,
  committedBaseLabelProblem,
  incomeScopeLabel,
  incomeScopeSentence,
  payeeSetChainCount,
} from "@/lib/market-income-scope";

/**
 * #1801 / R730 — the income count is labelled by its real scope.
 *
 * The fixture the row asks for: a host's report count 10× the Base-chain count must fail the "Base"
 * label. The committed record is that case at 11.9×, so the record itself must be refused.
 */
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x2F;/g, "/");

const html = text(renderToStaticMarkup(createElement(IncomeScopePanel)));

describe("#1801 the income count's scope", () => {
  it("labels the count across the shared payee set with the chain count derived from the set", () => {
    expect(payeeSetChainCount()).toBe(5);
    expect(incomeScopeLabel()).toBe("across the shared payee set (5 chains)");
    expect(html).toContain("across the shared payee set (5 chains)");
    expect(html).toContain('data-income-scope-chains="5"');
  });

  it("labels the report figure as the payee's income, repeated on each host sharing the payee", () => {
    expect(html).toContain("data-income-repeat-sentence");
    expect(html).toContain("the payee's income");
    expect(html).toContain("Income is the payee's total, repeated on each of its hosts");
  });

  it("prints the report figure, the Base share and the per-chain split where measured", () => {
    const sentence = incomeScopeSentence();
    expect(sentence).toContain("1,644 transfers");
    expect(sentence).toContain("$146,430.61");
    expect(sentence).toContain("138 transfers");
    expect(sentence).toContain("$16,988.42");
    for (const chain of ["Base", "Solana", "Polygon PoS", "Arbitrum One", "Lightning"]) {
      expect(html).toContain(chain);
    }
    // Solana is a count in hours, not a dollar figure, and says so.
    expect(html).toContain("at least 100 signatures in 5.6 h");
    expect(html).toContain("amounts not measured");
    // Polygon is a partial read and says at least.
    expect(html).toContain("at least 2 transfers / $125.51");
  });

  it("renders an unread chain as not measured with its reason, never as $0", () => {
    const arbitrum = INCOME_SCOPE.perChain.find((row) => row.chain === "eip155:42161");
    expect(arbitrum?.status).toBe("unread");
    expect(chainCell(arbitrum!)).toContain("not measured");
    expect(chainCell(arbitrum!)).not.toContain("$0");
    expect(html).toContain("unread, not zero");
  });

  it("refuses the Base label at 10x and allows it below", () => {
    expect(baseLabelProblem(1000, 100)).toContain("Base label is refused");
    expect(baseLabelProblem(1000, 100)).toContain("10.0×");
    expect(baseLabelProblem(999, 100)).toBeNull();
    expect(baseLabelProblem(200, 100)).toBeNull();
    expect(baseLabelProblem(1000, 0)).toContain("no Base denominator");
    // The committed record is 11.9x, so it is refused.
    expect(committedBaseLabelProblem()).toContain("Base label is refused");
    expect(html).toContain('data-income-scope-base-refusal="refused"');
  });

  it("never uses incomeOnBase as a label for the figure, only quoting it as the source's field name", () => {
    expect(INCOME_SCOPE.providerReport.reportedFieldName).toBe("incomeOnBase");
    // Quoted once, with the sentence that says the name is not the scope.
    expect(html.split("incomeOnBase").length - 1).toBe(1);
    expect(html).toMatch(/The source calls the field "incomeOnBase"; that name is not this figure.s scope\./);
  });

  it("fails the guard when the record's report count is not 10x the Base count", () => {
    const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
    const recordPath = join(root, "apps/console/src/lib/market-income-scope.record.json");
    const guard = join(root, "scripts/check-income-scope.mjs");
    // A lane's /tmp may be read-only; the fixture lives under the worktree and is removed after.
    const cloned = mkdtempSync(join(root, ".income-scope-"));
    try {
      const record = JSON.parse(readFileSync(recordPath, "utf8"));
      const base = record.perChain.find((row: { chain: string }) => row.chain === "eip155:8453");
      // A 10x fixture fails the Base label; a sub-10x record no longer shows the case and is refused too.
      base.transfers7d = Math.ceil(record.providerReport.transfers7d / 2);
      writeFileSync(join(cloned, "market-income-scope.record.json"), JSON.stringify(record));
      const run = () =>
        execFileSync("node", [guard, "--record", join(cloned, "market-income-scope.record.json")], { encoding: "utf8" });
      expect(run).toThrow();
    } finally {
      rmSync(cloned, { recursive: true, force: true });
    }
  });
});

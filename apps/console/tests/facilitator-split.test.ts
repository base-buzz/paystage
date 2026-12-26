import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FacilitatorSettlingPanel } from "@/components/FacilitatorSettlingPanel";
import {
  FACILITATOR_SPLIT,
  attributePayeesAcrossSettlers,
  facilitatorFigureProblems,
  facilitatorMetric,
  facilitatorSplitHeadline,
  facilitatorSplitProblems,
  formatFacilitatorMetric,
  type FacilitatorSplitMetric,
} from "@/lib/facilitator-split";

/**
 * #1961 / R870 — the facilitator split is a 20-address pool, not one address's share.
 *
 * The committed measurement: 53,514 of 53,767 transfers (99.5% by count) / $811.51 (67.2% by value)
 * settle through the 20-address pool; 74 other addresses carry 253 transfers / $397.01 (32.8% of
 * value); 67 self-settled transfers carry $381.90 (31.6%); 101 of 407 payees have more than one settler.
 */
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/g, "/");

const html = text(renderToStaticMarkup(createElement(FacilitatorSettlingPanel)));

describe("#1961 the facilitator split is labelled as a 20-address pool", () => {
  it("passes its own guard on the committed record", () => {
    expect(facilitatorSplitProblems(FACILITATOR_SPLIT)).toEqual([]);
  });

  it("states the pool's count share and value share, and never one address's share", () => {
    expect(html).toContain("20-address pool, not one address");
    expect(html).toContain("53,514 of 53,767 transfers");
    expect(html).toContain("99.5% by count");
    expect(html).toContain("$811.51");
    expect(html).toContain("67.2% by value");
    expect(html).toContain('data-facilitator-pool-addresses="20"');
    expect(html).toContain('data-facilitator-pool-count-share="99.5"');
    expect(html).toContain('data-facilitator-pool-value-share="67.2"');
  });

  it("states the residual 74 addresses and the 67 self-settled transfers", () => {
    expect(FACILITATOR_SPLIT.residual.addresses).toBe(74);
    expect(html).toContain("residual 74 addresses");
    expect(html).toContain("253 transfers");
    expect(html).toContain("$397.01");
    expect(html).toContain("32.8% by value");
    expect(html).toContain("67 self-settled transfers");
    expect(html).toContain("$381.90");
    expect(html).toContain("31.6% by value");
  });

  it("states 101 of 407 payees have more than one settler and the two largest are settled by all 20", () => {
    expect(html).toContain("101 of 407 payees have more than one settler");
    expect(html).toContain('data-label="Addresses"');
    expect(html).toContain('data-label="By count"');
    expect(html).toContain('data-label="By value"');
    expect(html).toContain("the two largest payees are each settled by all 20 pool addresses");
    expect(html).toContain("Per-payee attribution sums every settler's transfers and value across settlers; it is never one settler address's share.");
  });

  it("names count or value on every facilitator metric in the rendered table", () => {
    for (const group of ["pool", "residual", "selfSettled"] as const) {
      const count = formatFacilitatorMetric(facilitatorMetric(FACILITATOR_SPLIT, group, "count"));
      const value = formatFacilitatorMetric(facilitatorMetric(FACILITATOR_SPLIT, group, "value"));
      expect(count).toMatch(/by count$/);
      expect(value).toMatch(/by value$/);
      expect(html).toContain(count);
      expect(html).toContain(value);
    }
    expect(html).not.toMatch(/\bundefined\b/i);
    expect(html).not.toMatch(/\bNaN\b/);
  });

  it("prints the split on the board method page statement too", () => {
    const headline = facilitatorSplitHeadline();
    expect(headline).toContain("20-address pool");
    expect(headline).toContain("99.5% by count");
    expect(headline).toContain("67.2% by value");
    expect(headline).toContain("101 of 407 payees");
  });
});

describe("#1961 the guard fails a facilitator figure that is one address's share", () => {
  const poolCount = facilitatorMetric(FACILITATOR_SPLIT, "pool", "count");

  it("rejects a metric with no count/value dimension", () => {
    const broken = { ...poolCount, dimension: "" } as unknown as FacilitatorSplitMetric;
    expect(facilitatorFigureProblems(broken).join(" ")).toMatch(/does not name count or value/);
  });

  it("rejects a metric label that does not name its basis", () => {
    const broken = { ...poolCount, label: "20-address pool share" };
    expect(facilitatorFigureProblems(broken).join(" ")).toMatch(/label must name its basis/);
  });

  it("rejects an address-scoped figure and a one-address pool", () => {
    const scoped = { ...poolCount, address: "0x1111111111111111111111111111111111111111" };
    expect(facilitatorFigureProblems(scoped).join(" ")).toMatch(/one address's share/);
    const single = { ...poolCount, addresses: 1 };
    expect(facilitatorFigureProblems(single).join(" ")).toMatch(/one address's share/);
  });

  it("rejects a pool share no larger than one address's share (<= 5.1%)", () => {
    const oneAddressShare = { ...poolCount, sharePct: 5.1 };
    expect(facilitatorFigureProblems(oneAddressShare).join(" ")).toMatch(/one address's share/);
    const stillOne = { ...poolCount, sharePct: 4.9 };
    expect(facilitatorFigureProblems(stillOne).join(" ")).toMatch(/one address's share/);
  });

  it("fails the CLI guard on a fixture whose metric or pool is one address's share", () => {
    const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
    const recordPath = join(root, "apps/console/src/lib/facilitator-split.record.json");
    const guard = join(root, "scripts/check-facilitator-split.mjs");
    const cloned = mkdtempSync(join(root, ".facilitator-split-"));
    try {
      const write = (name: string, mutate: (draft: Record<string, any>) => void) => {
        const draft = JSON.parse(readFileSync(recordPath, "utf8"));
        mutate(draft);
        const file = join(cloned, name);
        writeFileSync(file, JSON.stringify(draft));
        return file;
      };
      const run = (file: string) => execFileSync("node", [guard, "--record", file], { encoding: "utf8" });

      const singleAddress = write("single-address.json", (draft) => {
        draft.pool.addresses = 1;
        draft.residual.addresses = 93;
        draft.metrics[0].addresses = 1;
      });
      expect(() => run(singleAddress)).toThrow(/one address's share/);

      const oneAddressShare = write("one-address-share.json", (draft) => {
        draft.metrics[0].sharePct = 5.0;
      });
      expect(() => run(oneAddressShare)).toThrow(/one address's share/);

      const noDimension = write("no-dimension.json", (draft) => {
        delete draft.metrics[1].dimension;
      });
      expect(() => run(noDimension)).toThrow(/does not name count or value/);
    } finally {
      rmSync(cloned, { recursive: true, force: true });
    }
  });
});

describe("#1961 per-payee attribution sums across settlers", () => {
  it("sums every settler's transfers and value for a payee, never one settler's share", () => {
    const payee = "0x8b29dabd6fbb5a09dacbc7978eaed66a8540721d";
    const transfers = [
      ...Array.from({ length: 10 }, (_, index) => ({
        payee,
        settler: `0x${String(index + 1).padStart(40, "0")}`,
        amountUsdc: 1,
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        payee,
        settler: `0x${String(index + 11).padStart(40, "0")}`,
        amountUsdc: 2,
      })),
      { payee: "0x7284d41b5b852f2bd4c99bdf95043d84452d299c", settler: `0x${"a".repeat(40)}`, amountUsdc: 0.5 },
    ];
    const rows = attributePayeesAcrossSettlers(transfers);
    const big = rows.find((row) => row.payee === payee)!;
    expect(big.transfers).toBe(20);
    expect(big.usdc).toBeCloseTo(30, 6);
    expect(big.settlerCount).toBe(20);
    expect(big.settlers).toHaveLength(20);
    expect(big.bySettler.reduce((total, row) => total + row.transfers, 0)).toBe(big.transfers);
    expect(big.bySettler.reduce((total, row) => total + row.usdc, 0)).toBeCloseTo(big.usdc, 6);
  });

  it("leaves a single-settler payee at that settler's total", () => {
    const rows = attributePayeesAcrossSettlers([
      { payee: "0xabc", settler: "0x1111111111111111111111111111111111111111", amountUsdc: 1.25 },
      { payee: "0xabc", settler: "0x1111111111111111111111111111111111111111", amountUsdc: 0.75 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payee: "0xabc", transfers: 2, settlerCount: 1 });
    expect(rows[0].usdc).toBeCloseTo(2, 6);
  });
});

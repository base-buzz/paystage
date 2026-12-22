import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { PayeeCohortPanel } from "@/components/PayeeCohortPanel";
import {
  COHORT_ARTEFACT,
  PAYEE_COHORTS,
  SIX_HOUR_SAMPLE,
  assertPayeeCohortTraceable,
  cohortWindowLabel,
  formatCohortShare,
  payeeCohortConcentration,
  payeeCohortSummary,
  reportedPayersLabel,
  sixHourSampleByPayee,
  type PayeeCohortArtifact,
  type PayeeCohortRow,
} from "@/lib/payee-cohorts";

/**
 * #1501 — the 7-day Base payer cohort must render all 59 payees with its window and Base-only
 * scope, beside the 6-hour sample and the reported multi-chain payers7d, saying "wallets, not
 * buyers" and never attributing a repeat wallet to the seller.
 */

function rowCells(markup: string): string[] {
  return markup
    .split("<tr")
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf("</tr>")))
    .filter((row) => row.includes("data-payee-cohort-row"));
}

function figureCells(markup: string): string[] {
  return [...markup.matchAll(/data-payee-cohort-figure="([^"]+)"[^>]*>/g)].map((match) => match[0]);
}

describe("#1501 the payees page renders the 7-day Base cohort beside the 6-hour sample and reported payers7d", () => {
  const markup = renderToStaticMarkup(createElement(PayeeMarketPage));
  const section = markup.slice(markup.indexOf("data-payee-cohorts"), markup.indexOf("data-repeat-payers"));

  it("renders all 59 payees and the window, Base-only scope and wallets-not-buyers sentence", () => {
    expect(section.length).toBeGreaterThan(0);
    expect(rowCells(markup)).toHaveLength(PAYEE_COHORTS.scope.payees);
    expect(PAYEE_COHORTS.scope.payees).toBe(59);
    expect(section).toContain(COHORT_ARTEFACT);
    expect(section).toContain(PAYEE_COHORTS.window.fromIso);
    expect(section).toContain(PAYEE_COHORTS.window.toIso);
    expect(section.replace(/<[^>]+>/g, " ")).toContain("Base only");
    expect(section.replace(/<[^>]+>/g, " ")).toContain("Wallets, not buyers");
    expect(section).toContain("data-payee-cohorts-window");
    expect(section).toContain('data-payee-cohorts-chain="base"');
  });

  it("carries a window and chain scope on every cohort figure cell", () => {
    const cells = figureCells(section);
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      const name = /data-payee-cohort-figure="([^"]+)"/.exec(cell)?.[1] ?? "?";
      if (name === "six-hour") {
        expect(cell).toContain("data-payee-cohorts-window=");
        expect(cell).toContain(SIX_HOUR_SAMPLE.chainScope);
      } else if (name === "reported-payers7d" || name === "summary-reported") {
        expect(cell).toContain("data-payee-cohorts-window=");
        expect(cell).toContain('data-payee-cohorts-chain="multi-chain"');
      } else {
        expect(cell, name).toContain("data-payee-cohorts-window=");
        expect(cell, name).toContain('data-payee-cohorts-chain="base"');
      }
    }
  });

  it("shows the 6-hour sample, the reported payers7d and the single/cross-seller split beside the 7-day Base cohort", () => {
    const text = section.replace(/<[^>]+>/g, " ");
    expect(text).toContain("6-hour sample");
    expect(text).toContain("2026-12-05");
    expect(text).toContain("reported payers7d");
    expect(text).toContain("2026-12-01");
    expect(text).toContain("multi-chain");
    expect(text).toContain("single-seller repeat");
    expect(text).toContain("cross-payee wallets");
    expect(section).toContain(`data-payee-cohorts-window="${cohortWindowLabel()}"`);
    expect(section).toContain(`data-payee-cohorts-window="${reportedPayersLabel()}"`);
    expect(PAYEE_COHORTS.summary.singleSellerRepeatWallets).toBeGreaterThanOrEqual(0);
    expect(PAYEE_COHORTS.summary.crossSellerWallets).toBeGreaterThanOrEqual(0);
  });

  it("re-derives each row from the artefact: one-off + repeat = base payers and high-repeat <= repeat", () => {
    for (const row of PAYEE_COHORTS.payees) {
      expect(row.oneOff + row.repeat).toBe(row.basePayers);
      expect(row.highRepeat).toBeLessThanOrEqual(row.repeat);
      expect(row.windowFrom).toBe(PAYEE_COHORTS.window.fromIso);
      expect(row.windowTo).toBe(PAYEE_COHORTS.window.toIso);
      expect(row.chain).toBe("base");
      if (row.baseTransfers === 0) {
        expect(row.top1Share).toBeNull();
        expect(row.top10Share).toBeNull();
      } else {
        expect(formatCohortShare(row.top1Share)).toMatch(/%$/);
        expect(formatCohortShare(row.top10Share)).toMatch(/%$/);
      }
      const rowMarkup = rowCells(markup).find((html) => html.includes(`data-payee-cohort-payee="${row.payee}"`));
      expect(rowMarkup).toBeDefined();
    }
    expect(payeeCohortSummary(PAYEE_COHORTS.payees)).toBe(PAYEE_COHORTS.summary);
  });

  it("matches the 6-hour sample by payout address instead of guessing a zero", () => {
    const sample = sixHourSampleByPayee();
    const matches = PAYEE_COHORTS.payees.filter((row) => Boolean(sample[row.payee.toLowerCase()]));
    expect(matches.length).toBeGreaterThan(0);
    for (const row of matches) {
      const found = sample[row.payee.toLowerCase()];
      expect(found.distinctPayers).toBe(found.oneOffWallets + found.repeatWallets);
    }
  });
});

describe("#1501 the guard refuses a cohort figure without its window, chain scope or safe attribution", () => {
  const first = PAYEE_COHORTS.payees[0];

  it("throws when a row drops its window or chain", () => {
    const noWindow: PayeeCohortRow[] = PAYEE_COHORTS.payees.map((row, index) =>
      index === 0 ? { ...row, windowFrom: "" } : row,
    );
    expect(() => assertPayeeCohortTraceable(noWindow, PAYEE_COHORTS)).toThrow(/window/i);
    const badChain: PayeeCohortRow[] = PAYEE_COHORTS.payees.map((row, index) =>
      index === 0 ? { ...row, chain: "ethereum" as unknown as "base" } : row,
    );
    expect(() => assertPayeeCohortTraceable(badChain, PAYEE_COHORTS)).toThrow(/chain/i);
    const notBase: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      scope: { ...PAYEE_COHORTS.scope, baseOnly: false },
    };
    expect(() => assertPayeeCohortTraceable(PAYEE_COHORTS.payees, notBase)).toThrow(/Base only/i);
  });

  it("throws when the scope drops the wallets-not-buyers sentence or attributes a repeat wallet to the seller", () => {
    const noWallets: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      scope: { ...PAYEE_COHORTS.scope, caveat: "Base only; these are buyers." },
    };
    expect(() => assertPayeeCohortTraceable(PAYEE_COHORTS.payees, noWallets)).toThrow(/wallets/i);
    const ownTraffic: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      scope: { ...PAYEE_COHORTS.scope, caveat: "Base only; wallets are addresses, not buyers; this is the seller's own traffic." },
    };
    expect(() => assertPayeeCohortTraceable(PAYEE_COHORTS.payees, ownTraffic)).toThrow(/attributes a repeat wallet/i);
  });

  it("throws when a row's cohorts do not close or a zero payee prints a top share", () => {
    const broken: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      payees: [{ ...first, repeat: first.repeat + 1 }, ...PAYEE_COHORTS.payees.slice(1)],
    };
    expect(() => assertPayeeCohortTraceable(broken.payees, broken)).toThrow(/repeat \+ oneOff/);
    const zeroIndex = PAYEE_COHORTS.payees.findIndex((row) => row.baseTransfers === 0);
    if (zeroIndex >= 0) {
      const withZero = PAYEE_COHORTS.payees.map((row, index) =>
        index === zeroIndex ? { ...row, top1Share: 0 as number | null } : row,
      );
      expect(() => assertPayeeCohortTraceable(withZero, PAYEE_COHORTS)).toThrow(/top share/i);
    }
  });

  it("the component refuses to render a bad artifact instead of printing a bare figure", () => {
    const broken: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      payees: PAYEE_COHORTS.payees.map((row, index) => (index === 0 ? { ...row, chain: undefined as unknown as "base" } : row)),
    };
    expect(() => renderToStaticMarkup(createElement(PayeeCohortPanel, { artifact: broken }))).toThrow(/chain/i);
  });
});


describe("#1808 the payer cohort says ownership, not a broad audience", () => {
  const concentration = payeeCohortConcentration(PAYEE_COHORTS.payees);
  const markup = renderToStaticMarkup(createElement(PayeeMarketPage));
  const section = markup.slice(markup.indexOf("data-payee-cohorts"), markup.indexOf("data-repeat-payers"));

  it("re-derives the concentration, top payee and retail-shaped tail from the same 59 rows", () => {
    expect(concentration.totalTransfers).toBe(1_449_630);
    expect(concentration.topPayees).toBe(10);
    expect(concentration.topTransfers).toBe(1_425_303);
    expect(concentration.topShare).toBeGreaterThan(0.983);
    expect(concentration.topShare).toBeLessThan(0.9833);
    expect(concentration.topPayee).toMatchObject({
      payee: "0x7284d41b5b852f2bd4c99bdf95043d84452d299c",
      hosts: 2,
      transfers: 988_108,
      wallets: 1_199,
    });
    expect(concentration.topPayee?.share).toBeGreaterThan(0.681);
    expect(concentration.topPayee?.share).toBeLessThan(0.6817);
    expect(Math.round(concentration.topPayee?.transfersPerWallet ?? 0)).toBe(824);
    expect(concentration.retail.payees).toBe(6);
    expect(concentration.retail.wallets).toBe(7_038);
    expect(concentration.retail.transfers).toBe(7_436);
    expect(concentration.retail.share).toBeLessThan(0.0052);
    expect(concentration.retail.share).toBeGreaterThan(0.005);
  });

  it("renders the ownership concentration with its window and Base-only scope beside the cohort table", () => {
    const text = section.replace(/<[^>]+>/g, " ");
    expect(section).toContain("data-payee-cohorts-concentration");
    expect(text).toContain("ownership, not a broad audience");
    expect(text).toContain("98.3%");
    expect(text).toContain("68.2%");
    expect(text).toContain("824");
    expect(text).toContain("7,038");
    expect(text).toContain("0.5%");
    expect(text).toContain("ax1-new.vercel.app");
    expect(text).toContain("Wallets are addresses, not buyers");
    expect(section).toContain(`data-payee-cohorts-window="${cohortWindowLabel()}"`);
    expect(section).toContain('data-payee-cohorts-chain="base"');
  });

  it("derives the concentration rather than hardcoding it, and refuses a broken artifact", () => {
    const base = PAYEE_COHORTS.payees.find((row) => row.baseTransfers > 0)!;
    const retailRow: PayeeCohortRow = {
      ...base,
      payee: "0x" + "11".repeat(20),
      baseTransfers: 10,
      basePayers: 5,
      oneOff: 4,
      repeat: 1,
      highRepeat: 0,
      top1Share: 0.5,
      top10Share: 1,
    };
    const wholesaleRow: PayeeCohortRow = {
      ...base,
      payee: "0x" + "22".repeat(20),
      baseTransfers: 90,
      basePayers: 10,
      oneOff: 1,
      repeat: 9,
      highRepeat: 0,
      top1Share: 0.5,
      top10Share: 1,
    };
    const fixture: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      scope: { ...PAYEE_COHORTS.scope, payees: 2 },
      payees: [retailRow, wholesaleRow],
    };
    const derived = payeeCohortConcentration(fixture.payees, fixture);
    expect(derived.topPayees).toBe(2);
    expect(derived.topShare).toBe(1);
    expect(derived.topPayee?.payee).toBe(wholesaleRow.payee);
    expect(derived.topPayee?.transfersPerWallet).toBe(9);
    expect(derived.retail).toMatchObject({ payees: 1, wallets: 5, transfers: 10 });
    expect(derived.retail.share).toBeCloseTo(0.1, 10);
    const broken: PayeeCohortArtifact = {
      ...fixture,
      payees: [{ ...retailRow, chain: "ethereum" as unknown as "base" }, wholesaleRow],
    };
    expect(() => payeeCohortConcentration(broken.payees, broken)).toThrow(/chain/i);
  });
});

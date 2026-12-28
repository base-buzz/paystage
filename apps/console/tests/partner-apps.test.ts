import { describe, expect, it } from "vitest";

import { deriveMarket } from "@/lib/board-model";
import { marketSellers } from "@/lib/listings";
import {
  PARTNER_APPS,
  cohortKeyForHost,
  countSellerCohorts,
  partnerAppBadge,
  partnerAppForHost,
  partnerAppForPayee,
  partnerAppRelationSentence,
  partnerAppsForConsoleHost,
  partnerAppSentence,
} from "@/lib/partner-apps";

/**
 * R453 / #1545 — Clash of Coins is an AX1 Console partner app, not a second seller.
 *
 * `console.ax1.vc/llms.txt` names "Partner apps in the Console: BlockRun, sport.fun, Upshot, Clash of Coins."
 * In the R241 seven-day Base USDC window, 449 of 478 Clash payers also pay AX1 (93.9%) while every other
 * provider overlaps AX1 at most 2.03% (2.0% to one decimal); the two payees are different. These tests pin the
 * label, the shared-payer number, the distinct payees and the once-per-cohort collapse.
 */
describe("the committed partner-app snapshot", () => {
  it("carries the exact AX1 Console partner-app quote and the dated measurement", () => {
    expect(PARTNER_APPS.measuredOn).toBe("2026-12-17");
    expect(PARTNER_APPS.relation.quote).toContain("Partner apps in the Console:");
    expect(PARTNER_APPS.relation.quote).toContain("Clash of Coins");
    expect(PARTNER_APPS.relation.source).toBe("https://console.ax1.vc/llms.txt");
    expect(PARTNER_APPS.relation.readAt).toBe("2026-12-17");
    expect(partnerAppRelationSentence()).toContain(PARTNER_APPS.relation.quote);
  });

  it("labels Clash of Coins as an AX1 Console partner app with the shared-payer number", () => {
    const app = partnerAppForHost("x402.clashofcoins.com");
    expect(app).not.toBeNull();
    expect(app?.label).toBe("AX1 Console partner app");
    expect(app?.console).toBe("AX1 Console");
    expect(app?.sharedPayers).toBe(449);
    expect(app?.payers).toBe(478);
    expect(app?.sharedPct).toBe(93.9);
    expect(app?.sharedPayersSentence).toContain("449 of 478");
    expect(app?.sharedPayersSentence).toContain("93.9%");
    expect(app?.sharedPayersSentence).toContain("payees are different");
    expect(partnerAppSentence("X402.ClashOfCoins.com")).toContain("AX1 Console partner app —");
    expect(partnerAppBadge("x402.clashofcoins.com")).toBe("AX1 Console partner app");
    expect(partnerAppBadge("ordinary.example")).toBeNull();
  });

  it("keeps Clash's own payee distinct from AX1 Console's payee", () => {
    const app = partnerAppForHost("x402.clashofcoins.com");
    expect(app?.distinctPayees).toBe(true);
    const ax1 = app?.consolePayees.map((payee) => payee.toLowerCase()) ?? [];
    const clash = app?.payees.map((payee) => payee.toLowerCase()) ?? [];
    expect(ax1.length).toBeGreaterThan(0);
    expect(clash.length).toBeGreaterThan(1);
    expect(clash.some((payee) => ax1.includes(payee))).toBe(false);
    expect(partnerAppForPayee(ax1[0])).toBeNull();
    expect(partnerAppForPayee(clash[0])?.host).toBe("x402.clashofcoins.com");
  });
});

describe("the AX1 Console cohort counts once", () => {
  it("groups the Console hosts and its partner app under one cohort key", () => {
    expect(cohortKeyForHost("console.ax1.vc")).toBe("ax1-console");
    expect(cohortKeyForHost("ax1-new.vercel.app")).toBe("ax1-console");
    expect(cohortKeyForHost("x402.clashofcoins.com")).toBe("ax1-console");
    expect(cohortKeyForHost("ordinary.example")).toBe("ordinary.example");
    expect(partnerAppsForConsoleHost("console.ax1.vc").map((app) => app.host)).toEqual(["x402.clashofcoins.com"]);
  });

  it("collapses the AX1 Console hosts and Clash of Coins to one cohort, not three sellers", () => {
    const counted = countSellerCohorts(["console.ax1.vc", "ax1-new.vercel.app", "x402.clashofcoins.com", "ordinary.example"]);
    expect(counted).toEqual({ hostListings: 4, cohorts: 2, collapsed: 2 });
    expect(countSellerCohorts(["x402.clashofcoins.com"])).toEqual({ hostListings: 1, cohorts: 1, collapsed: 0 });
  });

  it("attaches the partner-app record to the 402board market row and collapses the cohort once", () => {
    const sellers = marketSellers();
    const market = deriveMarket(sellers, [], Date.parse("2026-12-17T12:00:00Z"));
    const clash = market.rows.find((row) => row.host === "x402.clashofcoins.com");
    expect(clash?.partnerApp?.label).toBe("AX1 Console partner app");
    expect(clash?.partnerApp?.sharedPayers).toBe(449);
    expect(clash?.partnerApp?.payers).toBe(478);
    const ordinary = market.rows.find((row) => row.host !== "x402.clashofcoins.com" && row.host !== "console.ax1.vc" && row.host !== "ax1-new.vercel.app");
    expect(ordinary?.partnerApp ?? null).toBeNull();
    /* The exclusion map can drop a facilitator settlement payee from the ranked rows (#671/#1780), so the
       cohort count is over the rows the board actually ranks. */
    const expected = countSellerCohorts(market.rows.map((row) => row.host));
    expect(market.summary.sellerCohorts).toEqual(expected);
    expect(market.summary.sellerCohorts?.collapsed).toBeGreaterThanOrEqual(2);
  });
});

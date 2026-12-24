import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { PayeeSourceSetPanel } from "@/components/PayeeSourceSetPanel";
import {
  PAYEE_SOURCE_SETS,
  hostSourceSentence,
  payeeSourceProvenanceSentence,
  reportOnlySentence,
  treasuryCaveatSentence,
  x402ShareCaveatSentence,
} from "@/lib/market-payee-source-sets";
import { derivePayeeSourceSets, sourceSetProblems } from "../../../scripts/lib/market-payee-source-sets.mjs";

/**
 * #1830 / R788 — the payee set per host from both sources.
 *
 * The challenge names a `payTo` per network on the path that answered; the observatory report's
 * `payoutAddresses` is the union of per-route payees and shared payee sets. They agree on 7 of the
 * 10 top sellers measured 2026-12-21 and differ on three: moonbeam 6 report-only (5 the bitrefill
 * shared set, 1 a per-route ICP payee), vapinetwork 2 (1 per-route, 1 unconfirmed) and
 * surplusintelligence 1 unconfirmed (its probe returned 400).
 */
const text = (html: string) =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x2F;/g, "/").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

const html = text(renderToStaticMarkup(createElement(PayeeSourceSetPanel)));
const pageHtml = text(renderToStaticMarkup(createElement(PayeeMarketPage)));

/** The fixture the row asks for: every challenge payee also in the report, plus two report-only. */
const SUPERSET_FIXTURE = {
  schema: "paystage-r788-payee-source-sets/v1",
  at: "2026-12-21",
  networkAliases: { base: "eip155:8453" },
  sharedSet: { label: "the bitrefill shared set", addresses: ["0x480cd46e6fade651a0437deadda53d5c8e7d846a"] },
  sources: { challenge: {}, report: {} },
  caveats: {
    treasury: { text: "A payee is a treasury, not an x402-only wallet: it may take non-x402 flows.", basis: ["R57", "R262"] },
    x402Share: { text: "x402 is 9.0% by count and 0.02% by value.", basis: ["R777"], countSharePct: 9, valueSharePct: 0.02 },
  },
  hosts: [
    {
      host: "fixture.example",
      challenge: {
        status: 402,
        entries: [{ network: "base", address: "0x1111111111111111111111111111111111111111" }],
      },
      report: {
        entries: [
          { network: "eip155:8453", address: "0x1111111111111111111111111111111111111111" },
          { network: "eip155:8453", address: "0x2222222222222222222222222222222222222222" },
          { network: "eip155:137", address: "0x480cd46e6fade651a0437deadda53d5c8e7d846a" },
        ],
      },
      classification: { "0x480cd46e6fade651a0437deadda53d5c8e7d846a": { class: "shared", basis: "fixture" } },
    },
  ],
};

describe("#1830 the payee-source-sets record", () => {
  it("re-derives from R788 and passes its own guard", () => {
    const record = SUPERSET_FIXTURE;
    const derived = derivePayeeSourceSets(record);
    expect(sourceSetProblems(derived)).toEqual([]);
    const host = derived.hosts[0];
    expect(host.challengeCount).toBe(1);
    expect(host.reportCount).toBe(3);
    expect(host.reportOnlyCount).toBe(2);
    expect(host.challengeOnlyCount).toBe(0);
    expect(host.reportOnly.map((entry) => entry.address)).toEqual([
      "0x2222222222222222222222222222222222222222",
      "0x480cd46e6fade651a0437deadda53d5c8e7d846a",
    ]);
    expect(host.byClass.shared.entries).toBe(1);
    expect(host.byClass.unconfirmed.entries).toBe(1);
  });

  it("aliases the challenge's 'base' label to eip155:8453 so the same payee is not a difference", () => {
    const derived = derivePayeeSourceSets(SUPERSET_FIXTURE);
    expect(derived.hosts[0].challenge[0].network).toBe("eip155:8453");
    expect(derived.hosts[0].challengeOnly).toEqual([]);
  });

  it("pins the three measured differences", () => {
    const byHost = new Map(PAYEE_SOURCE_SETS.hosts.map((row) => [row.host, row]));
    const moonbeam = byHost.get("next.moonbeam.network")!;
    expect(moonbeam.reportOnlyCount).toBe(6);
    expect(moonbeam.byClass.shared.entries).toBe(5);
    expect(moonbeam.byClass["per-route"].entries).toBe(1);
    const vapi = byHost.get("api.vapinetwork.ai")!;
    expect(vapi.reportOnlyCount).toBe(2);
    expect(vapi.byClass["per-route"].entries).toBe(1);
    expect(vapi.byClass.unconfirmed.entries).toBe(1);
    const surplus = byHost.get("api.surplusintelligence.ai")!;
    expect(surplus.challengeRead).toBe(false);
    expect(surplus.byClass.unconfirmed.entries).toBe(1);
    expect(PAYEE_SOURCE_SETS.totals).toMatchObject({ hosts: 10, hostsAgree: 7, hostsReportWider: 2, hostsChallengeUnread: 1 });
  });

  it("refuses a record with no x402-share caveat and a record with an unclassified report-only entry", () => {
    const noShare = derivePayeeSourceSets({ ...SUPERSET_FIXTURE, caveats: { ...SUPERSET_FIXTURE.caveats, x402Share: undefined } });
    expect(sourceSetProblems(noShare).some((problem) => /x402-share/i.test(problem))).toBe(true);
    const noTreasury = derivePayeeSourceSets({ ...SUPERSET_FIXTURE, caveats: { ...SUPERSET_FIXTURE.caveats, treasury: undefined } });
    expect(sourceSetProblems(noTreasury).some((problem) => /treasury/i.test(problem))).toBe(true);
    const unread = derivePayeeSourceSets({
      ...SUPERSET_FIXTURE,
      hosts: [{ ...SUPERSET_FIXTURE.hosts[0], challenge: { status: 400, entries: [] } }],
    });
    expect(unread.hosts[0].challengeRead).toBe(false);
  });
});

describe("#1830 the panel shows both sets, the difference and both caveats", () => {
  it("renders the challenge and report sets for the hosts whose sources differ", () => {
    for (const host of ["next.moonbeam.network", "api.vapinetwork.ai", "api.surplusintelligence.ai"]) {
      expect(html).toContain(`data-payee-source-host="${host}"`);
      expect(html).toContain(`data-payee-source-challenge="${host}"`);
      expect(html).toContain(`data-payee-source-report="${host}"`);
    }
    expect(html).toContain('data-payee-source-report-only="next.moonbeam.network"');
    expect(html).toContain('data-payee-source-report-only="api.vapinetwork.ai"');
    expect(html).toContain("shared set");
    expect(html).toContain("per-route payee");
    expect(html).toContain("unconfirmed");
  });

  it("labels the payee a treasury and keeps the x402 share", () => {
    expect(html).toContain(treasuryCaveatSentence());
    expect(html).toContain("treasury");
    expect(html).toContain("non-x402");
    expect(html).toContain(x402ShareCaveatSentence());
    expect(html).toContain("9.0%");
    expect(html).toContain("0.02%");
    expect(html).toContain("R777");
    expect(html).toContain("R262");
  });

  it("names the sources and dates them", () => {
    expect(html).toContain(payeeSourceProvenanceSentence());
    expect(html).toContain("2026-12-19");
    expect(html).toContain("2026-12-21");
  });

  it("prints each differing host's sentence with its report-only count", () => {
    const moonbeam = PAYEE_SOURCE_SETS.hosts.find((row) => row.host === "next.moonbeam.network")!;
    expect(html).toContain(hostSourceSentence(moonbeam));
    expect(reportOnlySentence(moonbeam)).toBe("next.moonbeam.network: 6 report-only entries — 5 from the bitrefill shared set, 1 a per-route payee.");
    expect(html).toContain("5 from the bitrefill shared set, 1 a per-route payee");
    expect(hostSourceSentence(moonbeam)).toContain("6 report-only");
  });

  it("the payee page renders the panel", () => {
    expect(pageHtml).toContain("data-payee-source-sets");
    expect(pageHtml).toContain('id="payee-source-sets"');
  });
});

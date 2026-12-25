/**
 * #1545 — Clash of Coins is labelled an AX1 Console partner app, not a second seller.
 *
 * Every figure is re-derived from `ax1-partner-apps.generated.json` and from the committed ops
 * sources it quotes; the test renders the card and reads the numbers back out of the markup rather
 * than trusting the copy's own strings.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Ax1PartnerAppCard } from "@/components/board-site/Ax1PartnerAppCard";
import {
  AX1_PARTNER_APPS,
  PARTNER_LIMITS,
  clashPartnerSentence,
  formatPartnerShare,
  otherPartnerSentence,
  partnerWindowSentence,
  payerShare,
  questSentence,
} from "@/lib/ax1-partner-apps";

const clash = AX1_PARTNER_APPS.apps.find((app) => app.name === "Clash of Coins")!;
const blockrun = AX1_PARTNER_APPS.apps.find((app) => app.name === "BlockRun")!;
const html = renderToStaticMarkup(createElement(Ax1PartnerAppCard, { app: clash }));

describe("#1545 the Clash of Coins partner label", () => {
  it("re-derives the 93.9% from the artefact's own counts, not from copy", () => {
    expect(clash.payers).toBe(478);
    expect(clash.payersAlsoPayingConsole).toBe(449);
    expect(formatPartnerShare(payerShare(clash))).toBe("93.9%");
    expect(formatPartnerShare(payerShare(blockrun))).toBe("2.03%");
    expect(clashPartnerSentence()).toContain("449 of 478");
    expect(clashPartnerSentence()).toContain("93.9%");
    expect(clashPartnerSentence()).toContain("partner app, not a second seller");
  });

  it("names every other provider with its own share and refuses a share for the unmeasurable ones", () => {
    const sentence = otherPartnerSentence();
    expect(sentence).toContain("BlockRun 2.03% (4 of 197)");
    expect(sentence).toContain("sport.fun and Upshot have no x402 host or payee");
    for (const app of AX1_PARTNER_APPS.apps.filter((entry) => entry.status === "not-measurable")) {
      expect(app.payers).toBeUndefined();
      expect(sentence).not.toContain(`${app.name} 0`);
    }
  });

  it("keeps the two payees distinct and names the Supply Run quest that links them", () => {
    expect(clash.payeeDistinctFromConsole).toBe(true);
    expect(clash.payees).not.toContain(AX1_PARTNER_APPS.console.payee);
    expect(clash.quest?.partnerName).toBe("Clash of Coins");
    expect(clash.quest?.packPriceUsdc).toBe(0.02);
    expect(clash.quest?.consoleFeeUsdc).toBe(0.01);
    expect(clash.quest?.intervalMinutes).toBe(60);
    const sentence = questSentence();
    expect(sentence).toContain("The two payees are different");
    expect(sentence).toContain("Supply Run");
    expect(sentence).toContain("$0.02 ax1-hourly-resource-pack");
    expect(sentence).toContain("$0.01 console fee");
    expect(sentence).toContain("not independent demand");
  });

  it("states the window and the chain beside the share", () => {
    const window = partnerWindowSentence();
    expect(window).toContain("Base only");
    expect(window).toContain(AX1_PARTNER_APPS.window.fromAt);
    expect(window).toContain(AX1_PARTNER_APPS.window.toAt);
    expect(window).toContain("payer = the from address");
  });

  it("renders the share, both payees, the window and every limit", () => {
    expect(html).toContain('data-ax1-partner-app="Clash of Coins"');
    expect(html).toMatch(/data-partner-payers="478"/);
    expect(html).toMatch(/data-partner-shared-payers="449"/);
    expect(html).toMatch(/data-partner-share="93.9"/);
    expect(html).toContain("0x7284…299C");
    expect(html).toContain("0x8b29…721d");
    expect(html).toContain("data-partner-window");
    expect(html).toContain("Base only");
    for (const limit of PARTNER_LIMITS) {
      expect(html).toContain(limit.replace(/'/g, "&#x27;"));
    }
  });

  it("renders nothing for a different app", () => {
    expect(renderToStaticMarkup(createElement(Ax1PartnerAppCard, { app: blockrun }))).toBe("");
  });
});

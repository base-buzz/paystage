/**
 * #1800: the income surface prints the transfer-size histogram beside the income, and the two
 * value shares stay separate. The numbers are re-derived here from the committed artefact, so the
 * test fails if the page and the artefact disagree rather than if a sentence changed.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  INCOME_TICKET_SIZES,
  SHARED_PAYEE,
  formatTicketShare,
  histogramLine,
  ticketFindingSentence,
  ticketPayee,
  ticketShareSentence,
} from "@/lib/income-ticket-sizes";
import { IncomeTicketSizesPanel } from "@/components/board-site/IncomeTicketSizesPanel";

const shared = ticketPayee(SHARED_PAYEE)!;

describe("income transfer-size histogram (#1800)", () => {
  it("keeps the x402-scale share and the ticket share apart", () => {
    expect(shared.bands.reduce((sum, band) => sum + band.transfers, 0)).toBe(shared.transfers);
    expect(shared.x402ScaleShare).not.toBeNull();
    expect(shared.ticketShare).not.toBeNull();
    expect(shared.x402ScaleShare! + shared.ticketShare! + shared.overTicketShare!).toBeCloseTo(1, 3);
    expect(shared.x402ScaleShare!).toBeLessThan(shared.ticketShare!);
  });

  it("has both payees and does not merge moonbeam's own address into the shared one", () => {
    expect(INCOME_TICKET_SIZES.payees.length).toBeGreaterThanOrEqual(2);
    expect(ticketPayee("0x3574999dd4c96eb73bd6e11d4177010c83e14f5b")?.address).not.toBe(shared.address);
  });

  it("prints every band in the one-line histogram", () => {
    const line = histogramLine(shared);
    for (const band of shared.bands) expect(line).toContain(band.label);
    expect(line.split(",").length).toBe(shared.bands.length);
  });

  it("never rounds a tiny share up to 1%", () => {
    expect(formatTicketShare(0.000001)).toBe("<1%");
    expect(formatTicketShare(0)).toBe("0%");
    expect(formatTicketShare(null)).toBe("not measured");
  });

  it("labels the average instead of leading with it", () => {
    expect(ticketFindingSentence(shared)).toMatch(/average hides both modes/);
    expect(ticketShareSentence(shared)).toMatch(/ticket-sized/);
  });

  it("renders the histogram and both shares", () => {
    const html = renderToStaticMarkup(createElement(IncomeTicketSizesPanel));
    expect(html).toContain(`data-income-ticket-histogram="${shared.address}"`);
    expect(html).toContain("data-income-ticket-x402-share");
    expect(html).toContain("data-income-ticket-ticket-share");
    expect(html).toContain("data-income-ticket-moonbeam-own");
    for (const band of shared.bands) expect(html).toContain(`data-income-ticket-band="${band.key}"`);
  });
});

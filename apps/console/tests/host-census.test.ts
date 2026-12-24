import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostPayeeCensusPanel } from "@/components/board-site/HostPayeeCensusPanel";
import {
  HOST_CENSUS,
  formatHostCensusCount,
  hostCensusCoverageSentence,
  hostCensusSummarySentence,
  hostsWithMultiplePayees,
  payoutAddressSharedBoundarySentence,
  readHostCensus,
  sharedPayeeCaveatSentence,
  topSharedPayees,
  type HostCensusRecord,
} from "@/lib/host-census";
import { DISCOVERY_INDEX } from "@/lib/discovery-index";

function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1305 the census host payee rows", () => {
  it("a host row shows its distinct payees and names the unit", () => {
    const row = hostsWithMultiplePayees()[0];
    expect(row).toBeTruthy();
    expect(row.payee_count).toBe(row.payee_set?.length);
    const html = renderToStaticMarkup(createElement(HostPayeeCensusPanel));
    const text = textOf(createElement(HostPayeeCensusPanel));
    expect(html).toContain("data-host-payee-census");
    expect(html).toContain(`data-host-census-row="${row.host}"`);
    expect(text).toContain(row.host);
    expect(text).toContain(`${formatHostCensusCount(row.payee_count ?? 0)} payees`);
    expect(text).toContain(row.payee_set![0]);
    expect(text).toContain(row.top_payee!.slice(0, 8));
    expect(text).toContain(hostCensusSummarySentence());
    expect(text).toContain("unknown, not zero payees");
  });

  it("a payee shared across hostnames is visible and is not presented as proof of one company", () => {
    const shared = topSharedPayees()[0];
    expect(shared.host_count).toBeGreaterThan(1);
    const html = renderToStaticMarkup(createElement(HostPayeeCensusPanel));
    const text = textOf(createElement(HostPayeeCensusPanel));
    expect(html).toContain(`data-shared-payee="${shared.payee}"`);
    expect(text).toContain(shared.payee);
    expect(text).toContain(`${formatHostCensusCount(shared.host_count)} hostnames`);
    expect(text).toContain("shared settlement address");
    expect(text).toContain("not proof of the same company");
    expect(text).toContain(sharedPayeeCaveatSentence());
  });

  it("names payoutAddressShared as a boolean that is not a payee set", () => {
    const text = textOf(createElement(HostPayeeCensusPanel));
    expect(text).toContain("payoutAddressShared");
    expect(text).toContain("not a payee_set");
    expect(text).toContain("never used as one");
    expect(text).toContain(payoutAddressSharedBoundarySentence());
    expect(HOST_CENSUS.boundaries.payoutAddressShared).toMatch(/not a payee_set/);
    for (const row of HOST_CENSUS.rows) {
      expect("payoutAddressShared" in row).toBe(false);
    }
  });

  it("carries the payee count beside the host count on the coverage line", () => {
    const cdp = DISCOVERY_INDEX.indexes.cdp;
    const circle = DISCOVERY_INDEX.indexes.circle;
    expect(cdp.payees).toBe(2924);
    expect(circle.payees).toBe(145);
    expect(HOST_CENSUS.summary.hosts).toBe(5711);
    const text = textOf(createElement(HostPayeeCensusPanel));
    expect(text).toContain("Coverage:");
    expect(text).toContain(`${formatHostCensusCount(cdp.hosts)} hostnames and ${formatHostCensusCount(cdp.payees)} payees`);
    expect(text).toContain(`${formatHostCensusCount(circle.hosts)} hostnames and ${formatHostCensusCount(circle.payees)} payees`);
    expect(text).toContain(hostCensusCoverageSentence());
  });

  it("keeps a host with no payee address unknown, not zero payees", () => {
    const unknown = HOST_CENSUS.rows.find((row) => row.payee_count === null);
    expect(unknown).toBeTruthy();
    expect(unknown!.payee_set).toBeNull();
    expect(unknown!.top_payee).toBeNull();
    expect(HOST_CENSUS.summary.hosts_without_payee_set).toBe(
      HOST_CENSUS.rows.filter((row) => row.payee_count === null).length,
    );
    expect(textOf(createElement(HostPayeeCensusPanel))).toContain(
      `${formatHostCensusCount(HOST_CENSUS.summary.hosts_without_payee_set)} hostnames have no payee address in either index — unknown, not zero payees`,
    );
  });

  it("refuses a row whose count disagrees with its set, a stray boolean or a stale summary", () => {
    const base = HOST_CENSUS;
    const badRows = base.rows.map((row, index) => (index === 0 ? { ...row, payee_count: 1, payee_set: ["0xa"], top_payee: "0xa" } : row));
    const broken: unknown[] = [
      { ...base, rows: badRows, summary: { ...base.summary, hosts_with_payee_set: 1 } },
      { ...base, rows: base.rows.map((row, index) => (index === 0 ? { ...row, payoutAddressShared: true } : row)) },
      { ...base, shared_payees: [] },
      { ...base, summary: { ...base.summary, shared_payees: 0 } },
    ];
    for (const mutant of broken) {
      expect(() => readHostCensus(mutant as HostCensusRecord)).toThrow();
    }
  });
});

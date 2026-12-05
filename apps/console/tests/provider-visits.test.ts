import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PricedHostsTable } from "@/components/PricedHostsTable";
import {
  VISIT_STATES,
  providerVisitCopyProblems,
  visitStatusLabel,
  type PricedHostRow,
} from "@/lib/priced-hosts";

/**
 * #795 — prove the three-state guard both ways.
 *
 * One fixture host in each state must render as itself, with the finding that produced it; and a
 * sentence that collapses the states back into "answered / did not" or "live / not live" must fail.
 * These are fixtures, not another party's host: rendering them cannot depend on the network.
 */
function fixture(overrides: Partial<PricedHostRow> & Pick<PricedHostRow, "host" | "visitState">): PricedHostRow {
  return {
    priceUsd: 0.01,
    priceText: "$0.01",
    priceDate: "2026-11-30",
    origin: "probe",
    lastStatus: null,
    listedPath: null,
    checkedOn: null,
    neverVisitedReason: null,
    ...overrides,
  };
}

const confirmed = fixture({
  host: "confirmed.example",
  visitState: "confirmed",
  lastStatus: { code: 402, url: "https://confirmed.example/paid", date: "2026-12-06", kind: "priced-402", note: null },
  listedPath: "https://confirmed.example/paid",
});

const visitedUnpriced = fixture({
  host: "unpriced.example",
  visitState: "visited-unpriced",
  lastStatus: { code: 200, url: "https://unpriced.example/data", date: "2026-12-06", kind: "http", note: null },
  listedPath: "https://unpriced.example/data",
});

const neverVisited = fixture({
  host: "never.example",
  visitState: "never-visited",
  origin: "observatory-unchecked",
  neverVisitedReason: "no listed path exists in the committed provider record",
});

describe("#795 the three visit states, proved both ways", () => {
  it("renders a fixture host in each state as that state, never as a flag", () => {
    const markup = renderToStaticMarkup(createElement(PricedHostsTable, { rows: [confirmed, visitedUnpriced, neverVisited] }));
    expect(markup).toContain('data-visit-state="confirmed"');
    expect(markup).toContain('data-visit-state="visited-unpriced"');
    expect(markup).toContain('data-visit-state="never-visited"');
    expect(markup).toContain("HTTP 402 at https://confirmed.example/paid, seen 2026-12-06");
    expect(markup).toContain("HTTP 200 at https://unpriced.example/data, seen 2026-12-06");
    expect(markup).toContain("never visited — no listed path exists in the committed provider record");
    for (const state of VISIT_STATES) expect(markup).toContain(state);
    expect(markup).not.toMatch(/\blive\b/i);
  });

  it("keeps a failed probe a visible failure, not a status it never saw", () => {
    const timedOut = fixture({
      host: "timeout.example",
      visitState: "visited-unpriced",
      lastStatus: { code: null, url: "https://timeout.example/paid", date: "2026-12-06", kind: "timeout", note: "no answer within 8000 ms" },
      listedPath: "https://timeout.example/paid",
    });
    const label = visitStatusLabel(timedOut);
    expect(label).toContain("no HTTP answer");
    expect(label).toContain("timeout.example/paid");
    expect(label).not.toMatch(/HTTP \d{3}/);
    expect(label).not.toMatch(/\blive\b/i);
  });

  it("fails a sentence that collapses the states, and passes the published sentences", () => {
    const collapsed = [
      "3,545 hosts are live and 438 are not.",
      "3,545 priced hosts answered and 438 did not.",
      "1,235 priced hosts are never-visited and unreachable.",
    ];
    for (const sentence of collapsed) {
      expect(providerVisitCopyProblems(sentence), sentence).not.toEqual([]);
    }
    expect(
      providerVisitCopyProblems(
        "1,000 priced hosts are confirmed, 200 are visited-unpriced and 35 are never-visited.",
      ),
    ).toEqual([]);
  });
});

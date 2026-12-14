import { describe, expect, it } from "vitest";

import {
  NPM_CI_FLOOR_PER_WEEK,
  PUBLISHED_PACKAGES,
  buildPackageCallView,
  eventProvenance,
  formatEarliestCall,
  isExternalAttributedCall,
  type PackageCallEvent,
} from "@/lib/packages";

/**
 * #1113: the definition is the deliverable. These fixtures lock the two things the page must not blur —
 * an external call versus our own traffic, and `never` versus `0` — without a database.
 */

const NOW = new Date("2026-12-14T12:00:00.000Z");
const PAYER_A = `0x${"a".repeat(40)}`;
const PAYER_B = `0x${"b".repeat(40)}`;

function event(overrides: Partial<PackageCallEvent>): PackageCallEvent {
  return {
    ts: NOW.toISOString(),
    client_package: "@paystage/mcp",
    client_version: "0.8.19",
    source: "unknown-agent",
    caller_provenance: "unknown",
    decision: "pay",
    reason_codes: [],
    payer: null,
    ...overrides,
  };
}

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 86_400_000).toISOString();
}

describe("the external-call definition", () => {
  it("counts an unlabelled caller carrying a package, and excludes every label that means us", () => {
    expect(isExternalAttributedCall(event({}))).toBe(true);
    expect(isExternalAttributedCall(event({ source: "our-probe", caller_provenance: "own-probe" }))).toBe(false);
    expect(isExternalAttributedCall(event({ source: "dev-loadgen", caller_provenance: "own-loadgen" }))).toBe(false);
    expect(isExternalAttributedCall(event({ source: "operator-agent" }))).toBe(false);
    // Either stored shape saying "ours" is enough: a newer row with an old-header source must not slip through.
    expect(isExternalAttributedCall(event({ source: "dev-loadgen", caller_provenance: "unknown" }))).toBe(false);
    expect(isExternalAttributedCall(event({ source: "unknown-agent", caller_provenance: "own-ci" }))).toBe(false);
  });

  it("does not count a call with no client package, because it cannot be attributed to one", () => {
    expect(isExternalAttributedCall(event({ client_package: null }))).toBe(false);
    expect(isExternalAttributedCall(event({ client_package: "   " }))).toBe(false);
  });

  it("maps both vocabularies onto the four public labels", () => {
    expect(eventProvenance({ caller_provenance: "own-ci", source: null })).toBe("dev-loadgen");
    expect(eventProvenance({ caller_provenance: null, source: "test" })).toBe("our-probe");
    expect(eventProvenance({ caller_provenance: "unknown", source: "real" })).toBe("unknown-agent");
    // An older row's real source label must survive an `unknown` caller label; otherwise our own
    // operator traffic would be counted as external.
    expect(eventProvenance({ caller_provenance: "unknown", source: "operator-agent" })).toBe("operator-agent");
    expect(eventProvenance({ caller_provenance: null, source: null })).toBe("unknown-agent");
  });
});

describe("one row per package", () => {
  it("renders every published package even when it has no call at all", () => {
    const view = buildPackageCallView([], { now: NOW });
    expect(view.rows).toHaveLength(PUBLISHED_PACKAGES.length);
    expect(view.rows.map((row) => row.package).sort()).toEqual([...PUBLISHED_PACKAGES].sort());
    for (const row of view.rows) {
      expect(row.externalCalls7d).toBe(0);
      expect(row.distinctExternalPayers7d).toBe(0);
      expect(row.earliestExternalCall).toBeNull();
      expect(formatEarliestCall(row.earliestExternalCall)).toBe("never");
    }
    expect(view.externalCalls).toBe(0);
  });

  it("counts the 7d calls, distinct payers, versions and refusals for an external package", () => {
    const view = buildPackageCallView(
      [
        event({ ts: daysAgo(2), payer: PAYER_A, decision: "pay", reason_codes: [] }),
        event({ ts: daysAgo(1), payer: PAYER_A, decision: "do_not_pay", reason_codes: ["amount over cap"] }),
        event({ ts: daysAgo(0), payer: null, decision: "pay", client_version: "0.8.20" }),
        // A malformed payer is not a distinct payer; counting it would put a chain-impossible value in the column.
        event({ ts: daysAgo(0), payer: "not-an-address", decision: "pay" }),
        // Ours: in the window, but invisible to every external column.
        event({ ts: daysAgo(1), source: "dev-loadgen", caller_provenance: "own-loadgen", payer: PAYER_B }),
      ],
      { now: NOW },
    );

    const mcp = view.rows.find((row) => row.package === "@paystage/mcp")!;
    expect(mcp.externalCalls7d).toBe(4);
    expect(mcp.distinctExternalPayers7d).toBe(1); // the two calls from 0xAAAA are one payer
    expect(mcp.earliestExternalCall).toBe(daysAgo(2));
    expect(mcp.callsByVersion).toEqual([
      { label: "0.8.19", count: 3 },
      { label: "0.8.20", count: 1 },
    ]);
    expect(mcp.refusalsByReason).toEqual([{ label: "amount over cap", count: 1 }]);
    expect(view.attributedCalls).toBe(5);
    expect(view.externalCalls).toBe(4);
  });

  it("keeps the first call that predates the 7-day window, while the 7d counts stay at zero", () => {
    const view = buildPackageCallView([event({ ts: daysAgo(30), payer: PAYER_A })], { now: NOW });
    const mcp = view.rows.find((row) => row.package === "@paystage/mcp")!;
    expect(mcp.externalCalls7d).toBe(0);
    expect(mcp.distinctExternalPayers7d).toBe(0);
    expect(mcp.earliestExternalCall).toBe(daysAgo(30));
    expect(formatEarliestCall(mcp.earliestExternalCall)).toBe("2026-11-14");
  });

  it("shows a package seen in telemetry that is not in the published set, rather than dropping it", () => {
    const view = buildPackageCallView([event({ client_package: "@paystage/unlisted-example" })], { now: NOW });
    const row = view.rows.find((entry) => entry.package === "@paystage/unlisted-example")!;
    expect(row.published).toBe(false);
    expect(row.externalCalls7d).toBe(1);
    expect(row.earliestExternalCall).not.toBeNull();
  });

  it("never invents a version or a refusal when none was recorded", () => {
    const view = buildPackageCallView(
      [event({ client_version: null, decision: "do_not_pay", reason_codes: null })],
      { now: NOW },
    );
    const mcp = view.rows.find((row) => row.package === "@paystage/mcp")!;
    expect(mcp.callsByVersion).toEqual([{ label: "version not sent", count: 1 }]);
    expect(mcp.refusalsByReason).toEqual([{ label: "not recorded", count: 1 }]);
  });
});

describe("the npm floor is a named subtraction, not a hidden one", () => {
  it("publishes the measured floor beside the number", () => {
    expect(NPM_CI_FLOOR_PER_WEEK).toBe(1190);
  });
});

import { describe, expect, it } from "vitest";
import {
  DISCOVERY_FILES,
  OUTAGE_CLASS_LABELS,
  OUTAGE_REPROBE_LABELS,
  OUTAGE_STATEMENT,
  OUTAGE_THEMONEXUS,
  discoveryAllUp,
  latestReprobe,
  measuredOutageRows,
  outageLiveFlagSentence,
  outageRows,
  outageSentence,
  outageSummary,
} from "@/lib/outage-class";

/**
 * The #1627 outage class as the /liveness page reads it: six themonexus.com hosts on one origin
 * and one payee are an outage, not dead, and terminal.themonexus.com's live flag is its 502 probe
 * rather than the 2026-12-07 lastCheck that still says 402.
 */
describe("the outage class", () => {
  it("is six themonexus hosts, all outage, none dead, one origin and one payee", () => {
    const rows = outageRows();
    const summary = outageSummary(rows);
    expect(summary.hosts).toBe(6);
    expect(summary.outage).toBe(6);
    expect(summary.dead).toBe(0);
    expect(summary.unknown).toBe(0);
    expect(summary.originCount).toBe(1);
    expect(summary.payeeCount).toBe(1);
    expect(summary.origins[0]).toBe("187.77.71.153");
    expect(summary.payees[0]).toBe("CVWxHvN9MdWRGN6mEfDtUjmoypMtkTJX4mBRrhmhzKk2");
    for (const host of ["agentvet", "basketprice", "botcheck", "regradar", "rentcheck", "terminal"]) {
      expect(rows.some((row) => row.host === `${host}.themonexus.com`)).toBe(true);
    }
  });

  it("carries the first-seen 5xx date and the last 402 date", () => {
    const summary = outageSummary();
    expect(summary.first5xxDate).toBe("2026-12-16");
    expect(summary.last402Date).toBe("2026-12-14");
  });

  it("reads terminal.themonexus.com's live flag from the 502 probe, not the 12-07 lastCheck", () => {
    const terminal = outageRows().find((row) => row.host === "terminal.themonexus.com");
    expect(terminal?.observatoryLastCheck?.httpStatus).toBe(402);
    expect(terminal?.observatoryLastCheck?.at).toBe("2026-12-07T21:17:37.407Z");
    expect(terminal?.liveProbeStatus).toBe(502);
    expect(terminal?.live).toBe(false);
    expect(terminal?.liveFrom).toBe("latest-probe");
    expect(outageLiveFlagSentence()).toContain("terminal.themonexus.com");
    expect(outageLiveFlagSentence()).toContain("2026-12-07");
    expect(outageLiveFlagSentence()).toContain("502");
  });

  it("keeps a 5xx host out of dead, with root 200/403 and all three discovery files serving", () => {
    const rows = outageRows();
    for (const row of measuredOutageRows(rows)) {
      expect(row.dead).toBe(false);
      expect(row.notDead).toBe(true);
      expect(row.discoveryAllUp).toBe(true);
      expect(row.rootStatus === 200 || row.rootStatus === 403).toBe(true);
    }
    expect(measuredOutageRows(rows)).toHaveLength(6);
  });

  it("a 402 re-probe clears a host and never makes it dead", () => {
    const rows = outageRows();
    const summary = outageSummary(rows);
    expect(summary.cleared + summary.stillOutage).toBe(6);
    for (const row of rows) {
      if (row.reprobeState === "cleared") expect(row.dead).toBe(false);
    }
    expect(latestReprobe()).not.toBeNull();
  });

  it("states the class in one sentence, with the hosts, origin, payee and dates", () => {
    const sentence = outageSentence();
    for (const needle of ["6 themonexus.com hosts", "one origin", "one payee", "2026-12-16", "2026-12-14", "outage"]) {
      expect(sentence).toContain(needle);
    }
    expect(OUTAGE_STATEMENT).toContain("not a dead seller");
    expect(OUTAGE_THEMONEXUS.measuredOn).toBe("2026-12-18");
  });

  it("labels every class and re-probe state, and needs all three discovery files for an up discovery", () => {
    for (const row of outageRows()) {
      expect(OUTAGE_CLASS_LABELS[row.class]).toBeTruthy();
      expect(OUTAGE_REPROBE_LABELS[row.reprobeState]).toBeTruthy();
    }
    expect(DISCOVERY_FILES).toHaveLength(3);
    expect(discoveryAllUp({ "/llms.txt": 200, "/openapi.json": 200, "/.well-known/x402": 200 })).toBe(true);
    expect(discoveryAllUp({ "/llms.txt": 404, "/openapi.json": 200, "/.well-known/x402": 200 })).toBe(false);
  });
});

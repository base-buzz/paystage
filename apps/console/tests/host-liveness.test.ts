import { describe, expect, it } from "vitest";
import {
  HOST_LIVENESS,
  HOST_STATE_DEFINITIONS,
  HOST_STATE_LABELS,
  HOST_STATE_ORDER,
  livenessSummarySentence,
  liveResourceSentence,
  probedUrlSentence,
  rowsInState,
  stateLabel,
} from "@/lib/host-liveness";

/**
 * The root-404 host liveness view (#1379).
 *
 * A root-404 host is live only when a discovery-file resource answered 402; a discovery file alone is
 * discovery-only, not live; a root-404 host with no discovery file stays dead; and every row states
 * the URL that was probed. These cases read the same generated view the page renders.
 */
describe("the 402board host-liveness view", () => {
  it("pins the dated probe: 698 root-404 hosts, 74 live, 355 of 400 resources answering 402 across 98 hosts", () => {
    expect(HOST_LIVENESS.probeDate).toBe("2026-12-16");
    expect(HOST_LIVENESS.summary.hosts).toBe(698);
    expect(HOST_LIVENESS.summary.counts.live).toBe(74);
    expect(HOST_LIVENESS.summary.resources402).toBe(355);
    expect(HOST_LIVENESS.summary.resourcesProbed).toBe(400);
    expect(HOST_LIVENESS.summary.sampleHosts).toBe(98);
    expect(HOST_LIVENESS.summary.counts.dead).toBe(350);
  });

  it("shows every live host with its 402 resource count and a probed resource URL", () => {
    const live = rowsInState("live");
    expect(live).toHaveLength(HOST_LIVENESS.summary.counts.live);
    for (const row of live) {
      expect(row.live).toBe(true);
      expect(row.rootStatus).toBe(404);
      expect(row.resourceCount).toBeGreaterThanOrEqual(1);
      expect(row.probedUrl).toMatch(/^https:\/\//);
      expect(row.probedUrls).toContain(row.probedUrl);
      expect(row.reason).toContain("answered 402");
    }
    expect(live.reduce((n, row) => n + row.resourceCount, 0)).toBe(HOST_LIVENESS.summary.resources402);
  });

  it("keeps a discovery file whose resources all 404/405 out of live", () => {
    const discoveryOnly = rowsInState("discovery-only");
    expect(discoveryOnly.length).toBeGreaterThan(0);
    for (const row of discoveryOnly) {
      expect(row.live).toBe(false);
      expect(row.resourceCount).toBe(0);
      expect(row.discoveryStatus).toBe(200);
      expect(row.probedUrl).toMatch(/^https:\/\//);
    }
    const sampledWithout402 = discoveryOnly.filter((row) => row.resourcesProbed > 0);
    expect(sampledWithout402.length).toBeGreaterThan(0);
    for (const row of sampledWithout402) {
      expect(row.reason).toContain("none answered 402");
    }
  });

  it("keeps a root-404 host with no discovery file dead", () => {
    const dead = rowsInState("dead");
    expect(dead).toHaveLength(HOST_LIVENESS.summary.counts.dead);
    for (const row of dead) {
      expect(row.live).toBe(false);
      expect(row.rootStatus).toBe(404);
      expect(row.discoveryStatus).toBe(404);
      expect(row.resourceCount).toBe(0);
    }
  });

  it("never calls an unprobed discovery file live", () => {
    const unprobed = rowsInState("discovery-unprobed");
    expect(unprobed.length).toBeGreaterThan(0);
    for (const row of unprobed) {
      expect(row.live).toBe(false);
      expect(row.resourcesProbed).toBe(0);
      expect(row.resourcesTotal).toBeGreaterThan(0);
      expect(row.probedUrl).toBe(row.discoveryUrl);
    }
  });

  it("states the exact probed URLs and the method on the page copy", () => {
    const sentence = probedUrlSentence();
    expect(sentence).toContain("https://<host>/");
    expect(sentence).toContain("https://<host>/.well-known/x402");
    expect(sentence).toContain("no payment was made");
    expect(livenessSummarySentence()).toContain("698 hosts");
    expect(liveResourceSentence()).toContain("355 of 400");
    expect(liveResourceSentence()).toContain("not counted live");
  });

  it("has a label and definition for every state in display order", () => {
    expect(HOST_STATE_ORDER).toHaveLength(5);
    for (const state of HOST_STATE_ORDER) {
      expect(HOST_STATE_LABELS[state]).toBeTruthy();
      expect(HOST_STATE_DEFINITIONS[state]).toBeTruthy();
      expect(stateLabel(state)).toBe(HOST_STATE_LABELS[state]);
    }
  });

  it("carries the host payee record on every row and the payTo: zero rule in the view", () => {
    expect(HOST_LIVENESS.payeeRule).toContain("payTo: zero");
    expect(HOST_LIVENESS.payeeRule).toContain("multiPayee");
    for (const row of HOST_LIVENESS.rows) {
      expect(Array.isArray(row.payees)).toBe(true);
      expect(Array.isArray(row.payToLabels)).toBe(true);
      expect(typeof row.sampleCount).toBe("number");
      expect(typeof row.multiPayee).toBe("boolean");
      expect(typeof row.zeroPayToRoutes).toBe("number");
    }
    expect(HOST_LIVENESS.summary.hostsWithPayee).toBe(HOST_LIVENESS.rows.filter((row) => row.payee !== null).length);
    expect(HOST_LIVENESS.summary.multiPayeeHosts).toBe(HOST_LIVENESS.rows.filter((row) => row.multiPayee).length);
  });

  it("gives every row the probed URL that decided its state", () => {
    for (const row of HOST_LIVENESS.rows) {
      expect(row.probedUrl).toMatch(/^https:\/\//);
      expect(row.rootUrl).toBe(`https://${row.host}/`);
      expect(row.discoveryUrl).toBe(`https://${row.host}/.well-known/x402`);
    }
  });
});

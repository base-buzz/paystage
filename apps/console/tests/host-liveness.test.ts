import { describe, expect, it } from "vitest";
import {
  HOST_LIVENESS,
  HOST_STATE_DEFINITIONS,
  HOST_STATE_LABELS,
  HOST_STATE_ORDER,
  NOT_A_CHALLENGE_EVIDENCE,
  NOT_A_CHALLENGE_RULE,
  SAMPLE_CLASS_ORDER,
  discoveryChainSentence,
  livenessSummarySentence,
  liveResourceSentence,
  manifestlessAlternatesSentence,
  manifestSampleSentence,
  probedUrlSentence,
  rowsInState,
  sampleSetSentence,
  sampleText,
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
    expect(HOST_STATE_ORDER).toHaveLength(6);
    expect(HOST_STATE_ORDER).toContain("alternate-discovery");
    for (const state of HOST_STATE_ORDER) {
      expect(HOST_STATE_LABELS[state]).toBeTruthy();
      expect(HOST_STATE_DEFINITIONS[state]).toBeTruthy();
      expect(stateLabel(state)).toBe(HOST_STATE_LABELS[state]);
    }
    expect(stateLabel("dead")).toBe("No documented paid path");
    expect(stateLabel("dead")).not.toBe("Dead");
    expect(HOST_STATE_DEFINITIONS.dead.toLowerCase()).toContain("not a dead seller");
  });

  it("states the discovery read order and the 12-24 manifestless alternates counts", () => {
    const chain = discoveryChainSentence();
    expect(chain).toContain("/.well-known/x402");
    expect(chain).toContain("/openapi.json");
    expect(chain).toContain("/llms.txt");
    expect(chain).toContain("not labelled no documented paid path");

    const alt = HOST_LIVENESS.manifestlessAlternates;
    expect(alt).not.toBeNull();
    expect(alt?.nonVercelSellers).toBe(4982);
    expect(alt?.manifestless).toBe(1393);
    expect(alt?.alternates.openapi).toBe(659);
    expect(alt?.alternates.llms).toBe(445);
    expect(alt?.alternates.mcp).toBe(27);
    expect(alt?.alternates.agent).toBe(12);
    expect(alt?.alternates.any).toBe(737);
    expect(alt?.alternates.none).toBe(656);
    const sentence = manifestlessAlternatesSentence();
    for (const figure of ["1,393", "737", "659", "445", "27", "12", "656", "4,982"]) {
      expect(sentence).toContain(figure);
    }
    expect(sentence).toContain('"no documented paid path", not dead');
  });

  it("labels a 402 as a challenge only when PAYMENT-REQUIRED/payTo is present", () => {
    expect(NOT_A_CHALLENGE_RULE).toContain("PAYMENT-REQUIRED");
    expect(NOT_A_CHALLENGE_RULE).toContain("payTo");
    expect(NOT_A_CHALLENGE_RULE).toMatch(/platform 402/i);
    expect(NOT_A_CHALLENGE_RULE).toMatch(/not a challenge/i);
    expect(NOT_A_CHALLENGE_EVIDENCE).toMatch(/20 sellers/);
    expect(NOT_A_CHALLENGE_EVIDENCE).toMatch(/10 returned/);
    expect(NOT_A_CHALLENGE_EVIDENCE).toContain("2026-12-16");
    expect(NOT_A_CHALLENGE_EVIDENCE).toMatch(/selected from an outage list/);
    expect(HOST_STATE_DEFINITIONS.live).toContain("PAYMENT-REQUIRED");
    expect(HOST_STATE_DEFINITIONS.live).toContain("payTo");
    expect(HOST_STATE_DEFINITIONS.live).toMatch(/not a challenge/i);
    expect(liveResourceSentence()).toContain(NOT_A_CHALLENGE_RULE);
    expect(liveResourceSentence()).toContain(NOT_A_CHALLENGE_EVIDENCE);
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

  it("shows a manifest-advertised sample path instead of 'no free sample' for the hosts only the manifest reaches", () => {
    const sample = HOST_LIVENESS.manifestSample;
    expect(sample).not.toBeNull();
    expect(sample?.counts["manifest-only"]).toBe(506);
    expect(sample?.counts.both).toBe(300);
    expect(sample?.counts["nine-only"]).toBe(32);
    expect(sample?.counts.neither).toBe(90);
    for (const sampleClass of SAMPLE_CLASS_ORDER) {
      expect(sample?.counts[sampleClass]).toBeTypeOf("number");
    }
    const manifestOnly = HOST_LIVENESS.rows.filter((row) => row.sample?.sampleClass === "manifest-only");
    expect(manifestOnly.length).toBeGreaterThan(0);
    for (const row of manifestOnly) {
      expect(row.sample?.sampleSource).toBe("manifest");
      expect(row.sample?.samplePath).toMatch(/^\//);
      expect(row.sample?.ninePath).toBeNull();
      expect(sampleText(row)).toContain("from the manifest");
      expect(sampleText(row)).not.toContain("no free sample");
    }
    const liveWithManifest = manifestOnly.filter((row) => row.state === "live");
    expect(liveWithManifest.length).toBeGreaterThan(0);
  });

  it("says the sample set is the manifest's paths plus the nine, and counts the manifest-only hosts", () => {
    const setSentence = sampleSetSentence();
    expect(setSentence).toContain("manifest's advertised free/sample paths plus");
    expect(setSentence).toContain("/api/try");
    expect(setSentence).toContain("/demo");
    const summary = manifestSampleSentence();
    expect(summary).toContain("506");
    expect(summary).toContain("only on a manifest path");
    expect(summary).toContain("300");
    expect(summary).toContain("32");
    expect(summary).toContain("90");
    expect(HOST_LIVENESS.summary.sampleRows).toBe(
      HOST_LIVENESS.rows.filter((row) => row.sample && row.sample.sampleSource !== null).length,
    );
    expect(HOST_LIVENESS.summary.manifestOnlyRows).toBe(manifestOnlyCount());
  });
});

function manifestOnlyCount(): number {
  return HOST_LIVENESS.rows.filter((row) => row.sample?.sampleClass === "manifest-only").length;
}

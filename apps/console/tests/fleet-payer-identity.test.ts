import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import IDENTITY_JSON from "@/lib/fleet-payer-identity.generated.json";
import {
  identityFromClusterSet,
  identitySentence,
  identityTextProblems,
  readFleetPayerIdentity,
  RELAY_IS_NOT_A_BUYER,
} from "@/lib/fleet-payer-identity";
import { FleetPayerIdentityFigures } from "@/components/board-site/FleetPayerIdentityFigures";

/**
 * #1839 / R790 — a payer count is three questions, and the payer-identity figures keep them apart.
 *
 * The properties that make the figures publishable:
 *
 *  1. the committed artifact is valid on read, and a relay figure without its not-a-buyer sentence
 *     throws rather than rendering a group as an owner;
 *  2. a fleet-like cluster set (192 wallets, 109 funders, largest 45, 21 relay submitters of which 20
 *     share one funder) renders 192 / 109 / 21 rather than one number;
 *  3. a sentence that calls the fleet "N buyers" is refused.
 */

const FLEET_LIKE = (() => {
  const wallets: Array<{ wallet: string; funder: string; submitter: string; submitterFunder: string }> = [];
  // 109 funders: one of 45, 95 singletons and 13 more clusters summing to 52.
  const sizes = [45, ...Array(95).fill(1)];
  let rest = 192 - 140;
  for (let i = 0; i < 13; i += 1) {
    const take = Math.ceil(rest / (13 - i));
    sizes.push(take);
    rest -= take;
  }
  const submitters = Array.from({ length: 21 }, (_, i) => `0xrelay${i.toString(16).padStart(3, "0")}`);
  let n = 0;
  sizes.forEach((size, funderIndex) => {
    for (let i = 0; i < size; i += 1) {
      wallets.push({
        wallet: `0xwallet${(n++).toString(16).padStart(4, "0")}`,
        funder: `0xfunder${funderIndex.toString(16).padStart(3, "0")}`,
        submitter: submitters[n % submitters.length],
        submitterFunder: n % submitters.length === 20 ? "0xother" : "0x022e88961effbfd1e5ecde0fbd89e7006d9b05ef",
      });
    }
  });
  return { wallets };
})();

describe("fleet payer identity", () => {
  it("reads the committed artifact and refuses a relay figure with no not-a-buyer sentence", () => {
    const identity = readFleetPayerIdentity(IDENTITY_JSON);
    expect(identity.figures.authorising_wallets.value).toBe(192);
    expect(identity.figures.funding_clusters.clusters).toBe(109);
    expect(identity.figures.relay_submitters.count).toBe(21);
    const broken = JSON.parse(JSON.stringify(IDENTITY_JSON));
    broken.figures.relay_submitters.not_a_buyer = "";
    expect(() => readFleetPayerIdentity(broken)).toThrow(/not-a-buyer/);
  });

  it("keeps the three figures three on a fleet-like cluster set", () => {
    const figures = identityFromClusterSet(FLEET_LIKE);
    expect(figures.authorisingWallets).toBe(192);
    expect(figures.fundingClusters).toBe(109);
    expect(figures.largestCluster).toBe(45);
    expect(figures.relaySubmitters).toBe(21);
    expect(figures.relayFundedFromOneAddress).toBeGreaterThan(1);
    // three figures, not one: the counts differ and none is a relabelling of another
    expect(new Set([figures.authorisingWallets, figures.fundingClusters, figures.relaySubmitters]).size).toBe(3);
  });

  it("renders the three figures with the date, the method link and the not-a-buyer sentence", () => {
    const identity = readFleetPayerIdentity(IDENTITY_JSON);
    const html = renderToStaticMarkup(createElement(FleetPayerIdentityFigures, { identity }));
    expect(html).toContain("192");
    expect(html).toContain("109");
    expect(html).toContain("21");
    expect(html).toContain("2026-12-21");
    expect(html).toContain("https://402board.com/method");
    expect(html).toContain(RELAY_IS_NOT_A_BUYER);
    const text = html.replace(/<[^>]*href="([^"]+)"[^>]*>/g, " $1 ").replace(/<[^>]+>/g, " ");
    expect(identityTextProblems(text, identity)).toEqual([]);
  });

  it("refuses the retired one-number shape", () => {
    const identity = readFleetPayerIdentity(IDENTITY_JSON);
    const line = identitySentence(identity);
    expect(line).toContain("192 authorising wallets");
    expect(line).toContain("109 funding clusters");
    expect(line).toContain("21 relay submitters");
    expect(line).not.toMatch(/\d[\d,]*\s+buyers?/i);
    expect(identityTextProblems(`${line} · ${identity.measured_on} · ${identity.method_url} · ${RELAY_IS_NOT_A_BUYER}`, identity)).toEqual([]);
    const problems = identityTextProblems("192 buyers, 21 of them relayers", identity);
    expect(problems.some((p) => /one number for three questions/.test(p))).toBe(true);
  });
});

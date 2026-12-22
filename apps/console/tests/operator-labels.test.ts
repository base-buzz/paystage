import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OperatorClusterCard } from "@/components/board-site/OperatorClusterCard";
import fixture from "./fixtures/operator-labels.json";
import {
  OPERATOR_LABELS,
  fleetCountSentence,
  notSellersSentence,
  operatorClusterForPayee,
  operatorClusterLabel,
  operatorSetEntries,
  summarisePayeeClusters,
  type OperatorCluster,
} from "@/lib/operator-labels";

const GROKZILLA_PAYEE = "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69";

/**
 * #1658 — the x402-v2-mint fleet is Grokzilla on one payee: 84 hosts / 1 seller with set sizes
 * sweep 84, census 81, manifests 80, never 80 sellers. A multi-host payee renders one seller and
 * N host listings.
 */
describe("the Grokzilla operator label and fleet count", () => {
  const cluster = operatorClusterForPayee(GROKZILLA_PAYEE)!;
  const html = renderToStaticMarkup(createElement(OperatorClusterCard, { cluster }));

  it("looks the payee up case-insensitively and names the operator with both sites", () => {
    expect(cluster).toBeTruthy();
    expect(operatorClusterForPayee(GROKZILLA_PAYEE.toUpperCase().replace("0X", "0x"))?.payee).toBe(GROKZILLA_PAYEE);
    expect(operatorClusterLabel(cluster)).toBe("Grokzilla (grokzilla.shop / x402-micro-pay.com)");
    expect(OPERATOR_LABELS.date).toBe("2026-12-18");
  });

  it("keeps 84 hosts / 1 seller and the three dated set sizes", () => {
    expect(cluster.sellerCount).toBe(1);
    expect(cluster.hostListings).toBe(84);
    expect(fleetCountSentence(cluster)).toBe("84 hosts / 1 seller");
    expect(cluster.sets.sweep1214.total).toBe(84);
    expect(cluster.sets.sweep1214.mint).toBe(83);
    expect(cluster.sets.sweep1214.grokzilla).toBe(1);
    expect(cluster.sets.census1215.total).toBe(81);
    expect(cluster.sets.census1215.mint).toBe(80);
    expect(cluster.sets.census1215.grokzilla).toBe(1);
    expect(cluster.sets.manifests1218.total).toBe(80);
    expect(cluster.sets.manifests1218.mint).toBe(80);
    expect(cluster.sets.manifests1218.grokzilla).toBe(0);
    const sets = operatorSetEntries(cluster);
    expect(sets.map((set) => [set.key, set.total])).toEqual([
      ["sweep1214", 84],
      ["census1215", 81],
      ["manifests1218", 80],
    ]);
    expect(notSellersSentence(cluster)).toMatch(/not 80 sellers/);
  });

  it("renders the operator, 84 hosts / 1 seller, the set sizes and 84 host listing rows", () => {
    expect(cluster).toBeTruthy();
    expect(html).toContain("Grokzilla (grokzilla.shop / x402-micro-pay.com)");
    expect(html).toMatch(/data-seller-count="1"/);
    expect(html).toMatch(/data-host-listings="84"/);
    expect(html).toContain("84 hosts / 1 seller");
    expect(html).toMatch(/data-fleet-hosts[^>]*>84</);
    expect(html).toMatch(/data-fleet-seller[^>]*>1</);
    expect(html).toMatch(/data-cluster-set="sweep1214"[^>]*data-set-total="84"/);
    expect(html).toMatch(/data-cluster-set="census1215"[^>]*data-set-total="81"/);
    expect(html).toMatch(/data-cluster-set="manifests1218"[^>]*data-set-total="80"/);
    expect(html).toMatch(/sweep 84 hosts/);
    expect(html).toMatch(/census 81 hosts/);
    expect(html).toMatch(/manifests 80 hosts/);
    expect(html).toContain("not 80 sellers");
    expect((html.match(/data-host-listing=/g) ?? []).length).toBe(84);
    expect(html).toContain("x402-v2-mint-address-validate.vercel.app");
    expect(html).toContain("grokzilla.shop");
  });

  it("never counts the manifest hosts as 80 sellers", () => {
    expect(html).not.toMatch(/<strong>84 sellers/);
    expect(html).not.toMatch(/data-seller-count="80"/);
    expect(html).toContain("One seller, not 80 sellers.");
  });
});

describe("a multi-host payee renders one seller and N host listings", () => {
  it("groups N hosts on one payee to one seller and N host listings", () => {
    const summary = summarisePayeeClusters(fixture.listings);
    expect(summary.sellerCount).toBe(1);
    expect(summary.hostListings).toBe(fixture.expected.hostListings);
    expect(summary.hostListings).toBe(3);
    expect(summary.clusters).toHaveLength(1);
    expect(summary.clusters[0]).toMatchObject({ payee: fixture.cluster.payee, sellerCount: 1, hostListings: 3 });
    expect(summary.clusters[0].hosts).toEqual(fixture.cluster.hosts);
  });

  it("renders the fixture as one seller and N host listing rows", () => {
    const fixtureCluster = fixture.cluster as unknown as OperatorCluster;
    const html = renderToStaticMarkup(
      createElement(OperatorClusterCard, { cluster: fixtureCluster, hostListings: fixtureCluster.hosts }),
    );
    expect(html).toContain("Fixture Operator (fixture.example / alias.example)");
    expect(html).toMatch(/data-seller-count="1"/);
    expect(html).toMatch(/data-host-listings="3"/);
    expect(html).toMatch(/data-fleet-hosts[^>]*>3</);
    expect(html).toMatch(/data-fleet-seller[^>]*>1</);
    expect((html.match(/data-host-listing=/g) ?? []).length).toBe(fixture.expected.hostListings);
    for (const host of fixture.cluster.hosts) expect(html).toContain(host);
    expect(html).not.toMatch(/data-seller-count="3"/);
  });
});
